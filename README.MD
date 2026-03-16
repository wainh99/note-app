# 基于Cloudflare的在线记事本
使用Cloudflare Workers + D1 + R2构建的免费在线记事本，支持自动保存、密码保护、图片上传、分享等功能。

## 部署步骤
### 1. 准备工作
- 注册Cloudflare账号，绑定自定义域名（如abc.com）
- 创建GitHub仓库，将本项目代码推送至仓库

### 2. 创建Cloudflare资源
#### 2.1 创建D1数据库
```bash
npx wrangler login
npx wrangler d1 create note-db
npx wrangler d1 execute note-db --file=sql/schema.sql