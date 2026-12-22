## ショートカット（自分のよく使うものを登録すると便利）
default: containers-start
lint: frontend-lint idea-discussion-backend-lint admin-lint
format: frontend-format idea-discussion-backend-format admin-format
test: frontend-test idea-discussion-backend-test admin-test

# ターゲット定義（makefile は薄いラッパーとして使う。複雑な処理を書かずシンプルに保つこと）
containers-start:
	docker compose up

containers-stop:
	docker compose down

idea-discussion-containers-start:
	docker compose up frontend idea-backend mongo admin

idea-discussion-containers-build:
	docker compose up frontend idea-backend mongo admin --build

frontend-lint:
	cd vision/frontend && npm run lint

frontend-format:
	cd vision/frontend && npm run format

frontend-test:
	cd vision/frontend && npm run test

idea-discussion-backend-lint:
	cd vision/idea-discussion/backend && npm run lint

idea-discussion-backend-format:
	cd vision/idea-discussion/backend && npm run format

idea-discussion-backend-test:
	cd vision/idea-discussion/backend && npm run test

# Admin panel commands
admin-containers-start:
	docker compose up admin

admin-lint:
	cd vision/admin && npm run lint

admin-format:
	cd vision/admin && npm run format

admin-test:
	cd vision/admin && npm run test

admin-build:
	cd vision/admin && npm run build
