FROM node:20-alpine

WORKDIR /app

COPY package*.json ./
RUN npm ci --omit=dev

COPY src ./src

ENV NODE_ENV=production
ENV PORT=4000

RUN chown -R node:node /app
USER node

EXPOSE 4000

CMD ["node", "src/server.js"]
