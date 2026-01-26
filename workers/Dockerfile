FROM python:3.11-slim

WORKDIR /app

# Install system dependencies
RUN apt-get update && apt-get install -y \
    gcc \
    && rm -rf /var/lib/apt/lists/*

# Copy requirements and install Python dependencies
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

# Copy application code
COPY . .

# Install pipeline dependencies
WORKDIR /pipelines
#Here is code for pipelines
#COPY ../pipelines/requirements.txt .
#RUN pip install --no-cache-dir -r requirements.txt
RUN apt-get update && apt-get install -y docker.io && rm -rf /var/lib/apt/lists/*
WORKDIR /app

# Create non-root user
#RUN useradd -m -U appuser && \
#    chown -R appuser:appuser /app && \
#    chown -R appuser:appuser /pipelines

#USER appuser

# Default command (can be overridden)
#CMD ["celery", "-A", "app.celery_app", "worker", "--loglevel=info"]
CMD ["celery", "-A", "app.celery_app:celery_app", "worker", "--loglevel=info"]

