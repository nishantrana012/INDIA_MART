FROM node:22-slim

WORKDIR /app

COPY package.json package-lock.json* ./
RUN npm ci

COPY . .
RUN npm run typecheck && npm run build

CMD ["npx", "eve", "start"]
