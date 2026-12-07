FROM python:3.11-slim

ENV PYTHONUNBUFFERED=1 PIP_NO_CACHE_DIR=1
WORKDIR /app

# build tools are only needed if a wheel is missing (e.g. llama-cpp-python)
RUN apt-get update && apt-get install -y --no-install-recommends build-essential libgomp1 \
    && rm -rf /var/lib/apt/lists/*

COPY pyproject.toml README.md config.yaml ./
COPY backend ./backend
# the optional LLM extras (llm, narrator) are not installed: the deterministic template explainer is the default
RUN pip install -e ".[api,discovery]"

COPY docs ./docs
# run as an unprivileged user; data/ and docs/results are the only writable locations
RUN useradd --create-home --uid 10001 twin && mkdir -p /app/data /app/docs/results /app/models \
    && chown -R twin:twin /app/data /app/docs/results
USER twin
EXPOSE 8000
HEALTHCHECK --interval=15s --timeout=5s --start-period=60s --retries=5 \
    CMD python -c "import urllib.request,sys; sys.exit(0 if urllib.request.urlopen('http://127.0.0.1:8000/health',timeout=4).status==200 else 1)"
# models/ and data/ are mounted by docker-compose; without a GGUF the template explainer is used
CMD ["uvicorn", "causaltwin.api.main:app", "--host", "0.0.0.0", "--port", "8000"]
