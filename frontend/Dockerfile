# Local development server. Production serves the files that `pnpm build` makes.
FROM node:26-slim

RUN npm install --global pnpm@11.21.0

WORKDIR /app
RUN chown node:node /app
USER node

COPY --chown=node:node package.json pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile

COPY --chown=node:node . .

EXPOSE 5173
CMD ["pnpm", "exec", "vite", "--host"]
