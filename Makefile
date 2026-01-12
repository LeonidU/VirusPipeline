.PHONY: help build up down logs shell test clean migrate

help:
	@echo "Available commands:"
	@echo "  make build       - Build all Docker containers"
	@echo "  make up          - Start all services"
	@echo "  make down        - Stop all services"
	@echo "  make logs        - Show logs from all services"
	@echo "  make shell-api   - Open shell in API container"
	@echo "  make shell-worker - Open shell in worker container"
	@echo "  make test        - Run tests"
	@echo "  make clean       - Clean up containers and volumes"
	@echo "  make migrate     - Run database migrations"
	@echo "  make init-db     - Initialize database with default data"
	@echo "  make monitor     - Open Flower monitoring UI"

build:
	docker-compose build

up:
	docker-compose up -d
	@echo "Waiting for services to be ready..."
	@sleep 10
	@make init-db
	@echo ""
	@echo "Services are running:"
	@echo "  - API: http://localhost:8000"
	@echo "  - Frontend: http://localhost:3000"
	@echo "  - Flower (Celery monitoring): http://localhost:5555"
	@echo "  - MinIO Console: http://localhost:9001"
	@echo "  - PostgreSQL: localhost:5432"
	@echo "  - Redis: localhost:6379"

down:
	docker-compose down

logs:
	docker-compose logs -f

shell-api:
	docker exec -it pipeline_backend bash

shell-worker:
	docker exec -it pipeline_worker bash

test:
	docker-compose exec backend pytest tests/
	docker-compose exec worker pytest tests/

clean:
	docker-compose down -v
	docker system prune -f

migrate:
	docker-compose exec backend alembic upgrade head

init-db:
	docker-compose exec backend python -c "from app.db.init_db import init_db; from app.db.session import SessionLocal; db = SessionLocal(); init_db(db); db.close()"

monitor:
	@echo "Opening Flower monitoring UI..."
	@open http://localhost:5555 || xdg-open http://localhost:5555 || echo "Please open http://localhost:5555 in your browser"

# Development commands
dev-backend:
	cd backend && uvicorn app.main:app --reload --host 0.0.0.0 --port 8000

dev-worker:
	cd workers && celery -A app.celery_app worker --loglevel=info

dev-beat:
	cd workers && celery -A app.celery_app beat --loglevel=info

dev-frontend:
	cd frontend && npm start

# Database commands
db-reset:
	docker-compose exec backend python -c "from app.db.init_db import reset_db; reset_db()"
	@make init-db

db-shell:
	docker-compose exec postgres psql -U pipeline_user -d pipeline_db

# Queue commands
queue-purge:
	docker-compose exec backend python -c "from app.services.queue_service import QueueService; qs = QueueService(); qs.purge_queue('pipeline')"

queue-status:
	@curl -s http://localhost:8000/api/v1/jobs/queue/status | python -m json.tool
