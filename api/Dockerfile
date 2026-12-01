# Recette de la boite "api" (backend Node.js)
FROM node:20-alpine
WORKDIR /app

# 1) On installe les dependances (en premier, pour profiter du cache Docker)
COPY package*.json ./
RUN apk add --no-cache --virtual .build-deps python3 make g++ && test -f /usr/local/include/node/node.h && npm_config_nodedir=/usr/local npm ci --omit=dev && apk del .build-deps

# 2) On copie le code
COPY . .

EXPOSE 4000
CMD ["npm", "start"]
