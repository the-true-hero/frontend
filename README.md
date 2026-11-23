# truehero Frontend

truehero 图片来源搜索与入库的单页前端（`index.html`），配合 [the-true-hero/webapp](https://github.com/the-true-hero/webapp) 后端使用。

## 使用方式

1. **由 `webapp` 直接托管**：将 `index.html` 挂载至容器或本地路径，并设置 `WEB_FILE=/path/to/index.html`。
2. **静态服务 + 反向代理**：直接提供 `index.html`，并将 `/api/`、`/image/`、`/health`、`/docs`、`/openapi.json` 转发至 `webapp`（默认端口 `8100`）。
