FROM node:20-slim

RUN apt-get update && apt-get install -y git openssh-client && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev
COPY server.js ./

ENV PORT=8787
ENV CODYX_WORKSPACE=/workspace
RUN mkdir -p /workspace && chown node:node /workspace
VOLUME ["/workspace"]
EXPOSE 8787

USER node
CMD ["node", "server.js"]
