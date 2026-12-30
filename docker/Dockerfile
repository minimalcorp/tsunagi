# tsunagi ephemeral 環境用 Dockerfile
# apps/web/.devcontainer/Dockerfile をベースに、ephemeral 環境向けの調整を加えたもの

FROM node:24.12.0-bookworm AS base

RUN apt-get update && apt-get install -y \
    openssh-client \
    ca-certificates \
    git \
    git-lfs \
    curl \
    wget \
    vim \
    less \
    locales \
    && rm -rf /var/lib/apt/lists/*

# GitHub CLI（Orgs の repo 一覧・clone）。公式の apt リポジトリから入れる
RUN mkdir -p -m 755 /etc/apt/keyrings && \
    curl -fsSL https://cli.github.com/packages/githubcli-archive-keyring.gpg \
      -o /etc/apt/keyrings/githubcli-archive-keyring.gpg && \
    chmod go+r /etc/apt/keyrings/githubcli-archive-keyring.gpg && \
    echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/githubcli-archive-keyring.gpg] https://cli.github.com/packages stable main" \
      > /etc/apt/sources.list.d/github-cli.list && \
    apt-get update && apt-get install -y gh && rm -rf /var/lib/apt/lists/*

RUN sed -i -e 's/# ja_JP.UTF-8 UTF-8/ja_JP.UTF-8 UTF-8/' /etc/locale.gen && \
    sed -i -e 's/# en_US.UTF-8 UTF-8/en_US.UTF-8 UTF-8/' /etc/locale.gen && \
    locale-gen

ENV LANG=ja_JP.UTF-8 \
    LC_ALL=ja_JP.UTF-8

FROM base

RUN npm install -g npm@10.8.2

# Codex CLI（Codex タブ）
RUN npm install -g @openai/codex

# OpenCode CLI（OpenCode タブ）。npm の opencode-ai は v1 系のため GitHub のリリースから入れる。
# 推論サーバー（Ollama / LM Studio）はホストで動かし、compose の TSUNAGI_OLLAMA_URL 等で指す
ARG OPENCODE_VERSION=2.4.5
ARG TARGETARCH
RUN case "$TARGETARCH" in arm64) arch=arm64 ;; *) arch=x64 ;; esac && \
    curl -fsSL "https://github.com/anomalyco/opencode/releases/download/v${OPENCODE_VERSION}/opencode-linux-${arch}.tar.gz" \
      | tar xz -C /usr/local/bin opencode && \
    chmod 755 /usr/local/bin/opencode

WORKDIR /workspace

RUN mkdir -p /workspace/node_modules && chown node:node /workspace/node_modules
RUN mkdir -p /home/node/.npm && chown -R node:node /home/node/.npm

# uv (Serena MCP 用)
RUN curl -LsSf https://astral.sh/uv/install.sh | sh && \
    mv /root/.local/bin/uv /usr/local/bin/uv && \
    chmod 755 /usr/local/bin/uv && \
    mv /root/.local/bin/uvx /usr/local/bin/uvx && \
    chmod 755 /usr/local/bin/uvx

# SSH: known_hosts 事前登録 + .ssh ディレクトリ作成
RUN mkdir -p /home/node/.ssh && \
    ssh-keyscan github.com >> /home/node/.ssh/known_hosts && \
    chown -R node:node /home/node/.ssh && \
    chmod 700 /home/node/.ssh && \
    chmod 644 /home/node/.ssh/known_hosts

USER node

# Claude Code
RUN curl -fsSL https://claude.ai/install.sh | bash
ENV PATH="/home/node/.local/bin:$PATH"

RUN mkdir -p /home/node/.claude && \
    printf '[include]\n\tpath = ~/.gitconfig-host\n' > /home/node/.gitconfig
