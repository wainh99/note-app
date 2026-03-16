export default {
    async fetch(request, env, ctx) {
        const url = new URL(request.url);
        const path = url.pathname;

        // 1. 根路径跳转：ABC.COM -> ABC.COM/随机数字
        if (path === '/' || path === '') {
            const randomNoteId = Math.floor(Math.random() * 1000000000).toString();
            await env.DB.prepare(`INSERT OR IGNORE INTO notes (note_id) VALUES (?)`)
                .bind(randomNoteId)
                .run();
            return Response.redirect(`${url.origin}/${randomNoteId}`, 302);
        }

        // 2. 记事本页面路由：ABC.COM/123456
        const noteIdMatch = path.match(/^\/(\d+)$/);
        if (noteIdMatch) {
            const noteId = noteIdMatch[1];
            await env.DB.prepare(`INSERT OR IGNORE INTO notes (note_id) VALUES (?)`)
                .bind(noteId)
                .run();
            return new Response(await getNotePage(noteId), {
                headers: { 'Content-Type': 'text/html; charset=utf-8' }
            });
        }

        // 3. 分享链接路由：/share/88888888
        const shareMatch = path.match(/^\/share\/(\w+)$/);
        if (shareMatch) {
            const shareId = shareMatch[1];
            const shareResult = await env.DB.prepare(`SELECT note_id FROM shares WHERE share_id = ?`)
                .bind(shareId)
                .first();
            if (shareResult) {
                return Response.redirect(`${url.origin}/${shareResult.note_id}`, 302);
            }
            return new Response('分享链接不存在或已失效', { status: 404 });
        }

        // 4. 后台管理路由：/admin
        if (path === '/admin') {
            const authHeader = request.headers.get('Authorization');
            if (authHeader !== `Basic ${btoa(env.ADMIN_PASS)}`) {
                return new Response('未授权', {
                    status: 401,
                    headers: { 'WWW-Authenticate': 'Basic realm="Admin Area"' }
                });
            }
            const notes = await env.DB.prepare(`SELECT note_id FROM notes ORDER BY created_at DESC`).all();
            const adminPage = `
                <!DOCTYPE html>
                <html>
                <head><title>后台管理</title></head>
                <body>
                    <h1>所有记事本列表</h1>
                    <ul>
                        ${notes.results.map(n => `<li><a href="/${n.note_id}">/${n.note_id}</a></li>`).join('')}
                    </ul>
                </body>
                </html>
            `;
            return new Response(adminPage, { headers: { 'Content-Type': 'text/html' } });
        }

        // 5. API接口
        if (path.startsWith('/api/')) {
            return handleApiRequest(request, env);
        }

        return new Response('页面不存在', { status: 404 });
    }
};

// 获取记事本前端页面
async function getNotePage(noteId) {
    return `
<!DOCTYPE html>
<html>
<head>
    <meta charset="UTF-8">
    <title>在线记事本 - ${noteId}</title>
    <style>
        * { margin: 0; padding: 0; box-sizing: border-box; }
        body { font-family: Arial, sans-serif; height: 100vh; display: flex; flex-direction: column; }
        #editor { flex: 1; padding: 20px; border: none; outline: none; font-size: 16px; resize: none; }
        .toolbar { padding: 10px; background: #f0f0f0; border-top: 1px solid #ccc; }
        .toolbar button { padding: 8px 16px; margin-right: 10px; cursor: pointer; }
        .toolbar input[type="password"] { padding: 8px; margin-right: 10px; }
        #images { margin-top: 10px; display: flex; flex-wrap: wrap; gap: 10px; }
        #images img { max-height: 100px; border: 1px solid #ccc; }
        .status { color: #666; font-size: 12px; margin-top: 5px; }
    </style>
</head>
<body>
    <textarea id="editor" placeholder="在这里输入你的笔记内容..."></textarea>
    <div class="toolbar">
        <input type="password" id="passwordInput" placeholder="设置访问密码">
        <button onclick="setPassword()">设置密码</button>
        <button onclick="createShare()">创建分享链接</button>
        <input type="file" id="imageUpload" accept="image/*" onchange="uploadImage()">
        <div id="shareLink" style="margin-top: 5px;"></div>
        <div id="images"></div>
        <div class="status" id="status">未保存</div>
    </div>

    <script>
        const noteId = '${noteId}';
        let editor = document.getElementById('editor');
        let isSaving = false;

        // 初始化：加载内容
        async function loadContent() {
            const password = localStorage.getItem('note_${noteId}_password');
            const hasPassword = await checkPassword();
            if (hasPassword && !password) {
                const inputPwd = prompt('此笔记需要密码才能访问：');
                if (!await verifyPassword(inputPwd)) {
                    alert('密码错误');
                    window.location.href = '/';
                    return;
                }
                localStorage.setItem('note_${noteId}_password', inputPwd);
            }

            const res = await fetch(\`/api/load?noteId=\${noteId}\`);
            const data = await res.json();
            if (data.content) editor.value = data.content;
            loadImages();
            setInterval(autoSave, 30000);
        }

        // 自动保存
        async function autoSave() {
            if (editor.value) await saveContent();
        }

        // 保存内容
        async function saveContent() {
            if (isSaving) return;
            isSaving = true;
            document.getElementById('status').textContent = '正在保存...';
            try {
                await fetch('/api/save', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        noteId: noteId,
                        content: editor.value,
                        password: localStorage.getItem('note_${noteId}_password')
                    })
                });
                document.getElementById('status').textContent = '保存成功 (' + new Date().toLocaleTimeString() + ')';
            } catch (e) {
                document.getElementById('status').textContent = '保存失败';
            } finally {
                isSaving = false;
            }
        }

        // 设置密码
        async function setPassword() {
            const pwd = document.getElementById('passwordInput').value;
            if (!pwd) {
                alert('请输入密码');
                return;
            }
            await fetch('/api/setPassword', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ noteId: noteId, password: pwd })
            });
            localStorage.setItem('note_${noteId}_password', pwd);
            alert('密码设置成功，有效期1年');
        }

        // 检查是否有密码
        async function checkPassword() {
            const res = await fetch(\`/api/checkPassword?noteId=\${noteId}\`);
            return await res.json();
        }

        // 验证密码
        async function verifyPassword(pwd) {
            const res = await fetch('/api/verifyPassword', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ noteId: noteId, password: pwd })
            });
            return await res.json();
        }

        // 创建分享链接
        async function createShare() {
            const res = await fetch('/api/createShare', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ noteId: noteId })
            });
            const data = await res.json();
            const shareUrl = \`\${window.location.origin}/share/\${data.shareId}\`;
            document.getElementById('shareLink').innerHTML = \`分享链接：<a href="\${shareUrl}" target="_blank">\${shareUrl}</a>\`;
            navigator.clipboard.writeText(shareUrl);
        }

        // 上传图片
        async function uploadImage() {
            const file = document.getElementById('imageUpload').files[0];
            if (!file) return;
            const formData = new FormData();
            formData.append('image', file);
            formData.append('noteId', noteId);
            const res = await fetch('/api/uploadImage', {
                method: 'POST',
                body: formData
            });
            loadImages();
            document.getElementById('imageUpload').value = '';
        }

        // 加载图片
        async function loadImages() {
            const res = await fetch(\`/api/getImages?noteId=\${noteId}\`);
            const images = await res.json();
            const imagesDiv = document.getElementById('images');
            imagesDiv.innerHTML = '';
            images.forEach(img => {
                const imgElement = document.createElement('img');
                imgElement.src = img.image_url;
                imagesDiv.appendChild(imgElement);
            });
        }

        // 防抖函数
        function debounce(func, wait) {
            let timeout;
            return function() {
                clearTimeout(timeout);
                timeout = setTimeout(func, wait);
            };
        }

        editor.addEventListener('input', debounce(saveContent, 1000));
        window.onload = loadContent;
    </script>
</body>
</html>
    `;
}

// 处理API请求
async function handleApiRequest(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;
    const body = request.method === 'POST' ? await request.json() : {};

    // 加载笔记内容
    if (path === '/api/load' && request.method === 'GET') {
        const noteId = url.searchParams.get('noteId');
        const note = await env.DB.prepare(`SELECT content FROM notes WHERE note_id = ?`)
            .bind(noteId)
            .first();
        return Response.json({ content: note?.content || '' });
    }

    // 保存笔记内容
    if (path === '/api/save' && request.method === 'POST') {
        const { noteId, content } = body;
        await env.DB.prepare(`UPDATE notes SET content = ?, updated_at = CURRENT_TIMESTAMP WHERE note_id = ?`)
            .bind(content, noteId)
            .run();
        return Response.json({ success: true });
    }

    // 设置密码
    if (path === '/api/setPassword' && request.method === 'POST') {
        const { noteId, password } = body;
        const encoder = new TextEncoder();
        const hash = await crypto.subtle.digest('SHA-256', encoder.encode(password));
        const hashedPwd = Array.from(new Uint8Array(hash)).map(b => b.toString(16).padStart(2, '0')).join('');
        const expireDate = new Date();
        expireDate.setFullYear(expireDate.getFullYear() + 1);
        await env.DB.prepare(`UPDATE notes SET password = ?, password_expire = ? WHERE note_id = ?`)
            .bind(hashedPwd, expireDate.toISOString(), noteId)
            .run();
        return Response.json({ success: true });
    }

    // 检查是否有密码
    if (path === '/api/checkPassword' && request.method === 'GET') {
        const noteId = url.searchParams.get('noteId');
        const note = await env.DB.prepare(`SELECT password, password_expire FROM notes WHERE note_id = ?`)
            .bind(noteId)
            .first();
        if (note?.password && note.password_expire) {
            const now = new Date();
            const expire = new Date(note.password_expire);
            return Response.json(now < expire);
        }
        return Response.json(false);
    }

    // 验证密码
    if (path === '/api/verifyPassword' && request.method === 'POST') {
        const { noteId, password } = body;
        const note = await env.DB.prepare(`SELECT password, password_expire FROM notes WHERE note_id = ?`)
            .bind(noteId)
            .first();
        if (!note?.password) return Response.json(true);
        const now = new Date();
        const expire = new Date(note.password_expire);
        if (now > expire) return Response.json(true);
        const encoder = new TextEncoder();
        const hash = await crypto.subtle.digest('SHA-256', encoder.encode(password));
        const hashedPwd = Array.from(new Uint8Array(hash)).map(b => b.toString(16).padStart(2, '0')).join('');
        return Response.json(hashedPwd === note.password);
    }

    // 创建分享链接
    if (path === '/api/createShare' && request.method === 'POST') {
        const { noteId } = body;
        const shareId = Math.floor(Math.random() * 1000000000000).toString();
        await env.DB.prepare(`INSERT INTO shares (share_id, note_id) VALUES (?, ?)`)
            .bind(shareId, noteId)
            .run();
        return Response.json({ shareId });
    }

    // 上传图片到R2
    if (path === '/api/uploadImage' && request.method === 'POST') {
        const formData = await request.formData();
        const noteId = formData.get('noteId');
        const image = formData.get('image');
        const imageKey = `${noteId}/${Date.now()}-${image.name}`;
        await env.R2_BUCKET.put(imageKey, image, {
            httpMetadata: { contentType: image.type }
        });
        const imageUrl = `https://${env.R2_DOMAIN}/${imageKey}`;
        await env.DB.prepare(`INSERT INTO images (note_id, image_key, image_url) VALUES (?, ?, ?)`)
            .bind(noteId, imageKey, imageUrl)
            .run();
        return Response.json({ success: true });
    }

    // 获取图片列表
    if (path === '/api/getImages' && request.method === 'GET') {
        const noteId = url.searchParams.get('noteId');
        const images = await env.DB.prepare(`SELECT image_url FROM images WHERE note_id = ?`)
            .bind(noteId)
            .all();
        return Response.json(images.results);
    }

    return new Response('API不存在', { status: 404 });
}
