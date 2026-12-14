# Avril Harness runtime — imagen mínima (CLI + daemon + API /v1).
# Construir desde la raíz del repo: docker build -f packages/harness-runtime/Dockerfile .
FROM node:22-bookworm-slim
WORKDIR /app
ENV AVRIL_HOME=/data
COPY packages/harness-contracts ./packages/harness-contracts
COPY packages/harness-core ./packages/harness-core
COPY packages/harness-runtime ./packages/harness-runtime
RUN mkdir -p /data
EXPOSE 8787
ENTRYPOINT ["node", "--disable-warning=MODULE_TYPELESS_PACKAGE_JSON", "packages/harness-runtime/src/cli.ts"]
CMD ["help"]
