FROM node:22-bookworm-slim
WORKDIR /srv/ktv
COPY . .
RUN npm ci --omit=dev --no-audit --no-fund \
    && install -d -o node -g node /var/lib/ktv
USER node
CMD ["node", "scripts/serve.mjs"]
