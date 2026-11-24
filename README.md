# truehero Frontend

truehero 图片来源搜索与入库的静态前端，配合 [the-true-hero/backend](https://github.com/the-true-hero/backend) 后端使用。页面在 `index.html`，样式和交互代码在 `assets/`，无需构建。

## 用 Nginx 容器独立部署

先启动后端的 Docker Compose 项目，再从本仓库根目录启动前端。

```sh
docker compose up -d
docker compose exec frontend nginx -t
```

打开 `http://localhost:8080/`，访问 `/health` 确认后端连通，再上传一张图片验证搜索。可设置 `FRONTEND_PORT` 修改宿主机端口，例如 `FRONTEND_PORT=80 docker compose up -d`。

前端 Compose 项目只启动 Nginx，并加入后端项目的 `truehero_default` 网络，通过 Docker DNS 连接 `backend:8100`。如果后端使用其他网络名，启动前设置 `BACKEND_NETWORK`。选用的网络须能通过 `backend` 解析后端服务。

Nginx 在同一站点转发 `/api/`、`/image/`、`/health`、`/docs` 和 `/openapi.json`。配置允许 520 MiB 的请求体，为后端默认 512 MiB 批量上传限制留出 multipart 开销。代理读取超时为 60 秒，覆盖前端每次 25 秒的任务等待请求。
