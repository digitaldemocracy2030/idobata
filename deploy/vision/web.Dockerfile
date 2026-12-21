# いどばたビジョンの利用者画面と管理画面を静的ファイルにビルドし、nginx で配信する
# ビルドの context はリポジトリの root（deploy/vision/compose.yml を参照）

FROM node:20-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY vision/frontend/package.json vision/frontend/
COPY vision/admin/package.json vision/admin/
RUN npm ci --workspace=idobata-frontend --workspace=admin --include-workspace-root=false
COPY vision/frontend vision/frontend
COPY vision/admin vision/admin
# 空にすると、ブラウザはページを配信したのと同じホストの /api と /socket.io を呼ぶ
ARG VITE_API_BASE_URL=""
ENV VITE_API_BASE_URL=${VITE_API_BASE_URL}
RUN npm run build --workspace=idobata-frontend && npm run build --workspace=admin

FROM nginx:1.27-alpine
COPY deploy/vision/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/vision/frontend/dist /usr/share/nginx/frontend
COPY --from=build /app/vision/admin/dist /usr/share/nginx/admin
EXPOSE 8080 8081
