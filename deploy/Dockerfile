# Build from a clean, reviewed source archive with the repository root as context.
FROM node:24-bookworm-slim
WORKDIR /srv/diet
COPY package.json server.js ./
COPY lib/ ./lib/
COPY public/ ./public/
COPY scripts/ ./scripts/
ENV NODE_ENV=production PORT=3187 DODIET_DATA=/diary
USER node
CMD ["node","server.js"]
