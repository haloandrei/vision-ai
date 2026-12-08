FROM node:22-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM node:22-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3344
COPY package*.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=build /app/dist ./dist
COPY --from=build /app/server ./server
COPY --from=build /app/src/types.ts ./src/types.ts
RUN mkdir -p /app/data && chown -R node:node /app
USER node
EXPOSE 3344
VOLUME ["/app/data"]
CMD ["npm", "start"]
