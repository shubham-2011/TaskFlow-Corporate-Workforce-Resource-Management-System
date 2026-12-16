FROM node:22-bookworm-slim

WORKDIR /app

COPY --chown=node:node package.json package-lock.json ./
RUN mkdir -p /app/logs && chown node:node /app /app/logs
USER node
RUN npm ci --omit=dev

COPY --chown=node:node src ./src

ENV NODE_ENV=development
EXPOSE 4000

CMD ["npm", "start"]
