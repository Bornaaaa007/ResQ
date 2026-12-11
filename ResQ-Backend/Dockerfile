# ResQ API container (works on Render, Railway, Fly.io, any Docker host).
# Build:  docker build -t resq-api .
# Run:    docker run --rm -p 3000:3000 --env-file .env resq-api
FROM node:22-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json tsconfig.build.json nest-cli.json ./
COPY src ./src
RUN npm run build && npm prune --omit=dev

FROM node:22-slim
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package.json ./
# The platform injects PORT (Render, Railway, Fly). The app listens on 0.0.0.0:$PORT (default 3000).
EXPOSE 3000
USER node
CMD ["node", "dist/main.js"]
