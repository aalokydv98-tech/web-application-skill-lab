#!/usr/bin/env python3
"""Student Task Manager — Python HTTP + SQLite backend server."""

from __future__ import annotations

import json
import mimetypes
import re
import sys
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, unquote, urlparse

from app.config import Config, load_config
from app.database import init_db
from app.repository import TaskRepository
from app.validation import ValidationError, validate_task_payload

STATIC_DIR = Path(__file__).resolve().parent / "static"
TASK_ID_RE = re.compile(r"^/api/tasks/(\d+)$")

# Ensure consistent MIME types across platforms
mimetypes.add_type("application/javascript", ".js")
mimetypes.add_type("text/css", ".css")
mimetypes.add_type("image/svg+xml", ".svg")


def create_handler(config: Config, repo: TaskRepository):
    class StudentTaskHandler(BaseHTTPRequestHandler):
        server_version = "StudentTaskManager/1.0"

        def log_message(self, fmt: str, *args: Any) -> None:
            if config.debug:
                sys.stderr.write(f"[{self.log_date_time_string()}] {fmt % args}\n")

        # --- Response helpers ---
        def _send_security_headers(self) -> None:
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("X-Frame-Options", "DENY")
            self.send_header("Referrer-Policy", "strict-origin-when-cross-origin")

        def _send_json(self, payload: Any, status: int = HTTPStatus.OK) -> None:
            body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self._send_security_headers()
            self.end_headers()
            self.wfile.write(body)

        def _send_error_json(
            self,
            message: str,
            status: int = HTTPStatus.BAD_REQUEST,
            field_errors: dict[str, str] | None = None,
        ) -> None:
            payload: dict[str, Any] = {"error": message}
            if field_errors:
                payload["field_errors"] = field_errors
            self._send_json(payload, status=status)

        def _read_json_body(self) -> Any:
            length_header = self.headers.get("Content-Length", "0").strip()
            try:
                content_length = int(length_header)
            except ValueError as exc:
                raise ValidationError("Invalid Content-Length header.") from exc

            if content_length < 0:
                raise ValidationError("Invalid Content-Length header.")
            if content_length > config.max_body_bytes:
                raise ValidationError("Request payload is too large.")
            if content_length == 0:
                raise ValidationError("Request body cannot be empty.")

            raw = self.rfile.read(content_length)
            try:
                return json.loads(raw.decode("utf-8"))
            except (UnicodeDecodeError, json.JSONDecodeError) as exc:
                raise ValidationError("Request body must be valid JSON.") from exc

        def _serve_static(self, url_path: str) -> None:
            rel_path = unquote(url_path).lstrip("/")
            if not rel_path:
                rel_path = "index.html"

            candidate = (STATIC_DIR / rel_path).resolve()
            if not str(candidate).startswith(str(STATIC_DIR.resolve())):
                self._send_error_json("Forbidden path.", HTTPStatus.FORBIDDEN)
                return

            if candidate.is_dir():
                candidate = candidate / "index.html"

            if not candidate.is_file():
                # Fallback to SPA index for non-API routes without file extension
                if "." not in Path(rel_path).name:
                    candidate = STATIC_DIR / "index.html"
                else:
                    self._send_error_json("Resource not found.", HTTPStatus.NOT_FOUND)
                    return

            mime_type, _ = mimetypes.guess_type(str(candidate))
            content = candidate.read_bytes()
            self.send_response(HTTPStatus.OK)
            self.send_header("Content-Type", f"{mime_type or 'application/octet-stream'}; charset=utf-8"
                             if (mime_type or "").startswith(("text/", "application/javascript", "application/json", "image/svg"))
                             else (mime_type or "application/octet-stream"))
            self.send_header("Content-Length", str(len(content)))
            self.send_header("Cache-Control", "no-cache")
            self._send_security_headers()
            self.end_headers()
            self.wfile.write(content)

        # --- HTTP verbs ---
        def do_GET(self) -> None:  # noqa: N802
            parsed = urlparse(self.path)
            path = parsed.path
            query = parse_qs(parsed.query)

            try:
                if path == "/api/health":
                    self._send_json({"status": "ok", "database": config.db_path.name})
                    return

                if path == "/api/dashboard":
                    self._send_json(repo.get_dashboard())
                    return

                if path == "/api/reminders":
                    raw_hours = query.get("window_hours", [None])[0]
                    hours = None
                    if raw_hours is not None:
                        try:
                            hours = max(1, min(720, int(raw_hours)))
                        except ValueError:
                            self._send_error_json("window_hours must be an integer.")
                            return
                    self._send_json(repo.get_reminders(window_hours=hours))
                    return

                if path == "/api/courses":
                    self._send_json({"courses": repo.get_courses()})
                    return

                if path == "/api/tasks":
                    tasks = repo.list_tasks(
                        search=query.get("search", [""])[0],
                        status=query.get("status", [""])[0],
                        priority=query.get("priority", [""])[0],
                        category=query.get("category", [""])[0],
                        course=query.get("course", [""])[0],
                        due_filter=query.get("due", [""])[0],
                        sort=query.get("sort", ["due_date"])[0],
                    )
                    self._send_json({"tasks": tasks, "count": len(tasks)})
                    return

                match = TASK_ID_RE.match(path)
                if match:
                    task = repo.get_task(int(match.group(1)))
                    if not task:
                        self._send_error_json("Task not found.", HTTPStatus.NOT_FOUND)
                        return
                    self._send_json({"task": task})
                    return

                if path.startswith("/api/"):
                    self._send_error_json("API endpoint not found.", HTTPStatus.NOT_FOUND)
                    return

                self._serve_static(path)
            except Exception as exc:  # pragma: no cover - defensive runtime guard
                self._send_error_json(
                    str(exc) if config.debug else "Internal server error.",
                    HTTPStatus.INTERNAL_SERVER_ERROR,
                )

        def do_POST(self) -> None:  # noqa: N802
            parsed = urlparse(self.path)
            if parsed.path != "/api/tasks":
                self._send_error_json("API endpoint not found.", HTTPStatus.NOT_FOUND)
                return

            try:
                body = self._read_json_body()
                cleaned = validate_task_payload(body, partial=False)
                created = repo.create_task(cleaned)
                self._send_json({"task": created}, status=HTTPStatus.CREATED)
            except ValidationError as exc:
                self._send_error_json(exc.message, HTTPStatus.BAD_REQUEST, exc.field_errors)
            except Exception as exc:  # pragma: no cover
                self._send_error_json(
                    str(exc) if config.debug else "Failed to create task.",
                    HTTPStatus.INTERNAL_SERVER_ERROR,
                )

        def _handle_update(self) -> None:
            parsed = urlparse(self.path)
            match = TASK_ID_RE.match(parsed.path)
            if not match:
                self._send_error_json("API endpoint not found.", HTTPStatus.NOT_FOUND)
                return

            task_id = int(match.group(1))
            try:
                body = self._read_json_body()
                partial = self.command == "PATCH"
                cleaned = validate_task_payload(body, partial=partial)
                updated = repo.update_task(task_id, cleaned)
                if not updated:
                    self._send_error_json("Task not found.", HTTPStatus.NOT_FOUND)
                    return
                self._send_json({"task": updated})
            except ValidationError as exc:
                self._send_error_json(exc.message, HTTPStatus.BAD_REQUEST, exc.field_errors)
            except Exception as exc:  # pragma: no cover
                self._send_error_json(
                    str(exc) if config.debug else "Failed to update task.",
                    HTTPStatus.INTERNAL_SERVER_ERROR,
                )

        def do_PUT(self) -> None:  # noqa: N802
            self._handle_update()

        def do_PATCH(self) -> None:  # noqa: N802
            self._handle_update()

        def do_DELETE(self) -> None:  # noqa: N802
            parsed = urlparse(self.path)
            match = TASK_ID_RE.match(parsed.path)
            if not match:
                self._send_error_json("API endpoint not found.", HTTPStatus.NOT_FOUND)
                return

            task_id = int(match.group(1))
            try:
                deleted = repo.delete_task(task_id)
                if not deleted:
                    self._send_error_json("Task not found.", HTTPStatus.NOT_FOUND)
                    return
                self._send_json({"deleted": True, "id": task_id})
            except Exception as exc:  # pragma: no cover
                self._send_error_json(
                    str(exc) if config.debug else "Failed to delete task.",
                    HTTPStatus.INTERNAL_SERVER_ERROR,
                )

    return StudentTaskHandler


def create_server(config: Config | None = None) -> ThreadingHTTPServer:
    cfg = config or load_config()
    init_db(cfg.db_path, seed_sample_data=cfg.seed_sample_data)
    repo = TaskRepository(cfg.db_path, reminder_window_hours=cfg.reminder_window_hours)
    handler = create_handler(cfg, repo)
    return ThreadingHTTPServer((cfg.host, cfg.port), handler)


def main() -> None:
    cfg = load_config()
    server = create_server(cfg)
    url = f"http://{cfg.host}:{cfg.port}"
    print(f"Student Task Manager running at {url}")
    print(f"SQLite database: {cfg.db_path}")
    print("Press Ctrl+C to stop.")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nShutting down server...")
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
