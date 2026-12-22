"""API errors. Every error body is {"error": {"code", "message"}, "detail": ...}."""
from fastapi import FastAPI, HTTPException, Request
from fastapi.encoders import jsonable_encoder
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException


class ApiError(HTTPException):
    def __init__(self, status_code: int, code: str, message: str, retry_after: int | None = None,
                 extra: dict | None = None):
        headers = {"Retry-After": str(retry_after)} if retry_after else None
        super().__init__(status_code, message, headers)
        self.code = code
        self.extra = extra or {}  # more fields for the "error" object


def _body(code: str, message: str, detail: object = None) -> dict:
    # "detail" is FastAPI's own field, kept for existing clients
    return {"error": {"code": code, "message": message}, "detail": detail or message}


def install_error_handlers(app: FastAPI) -> None:
    @app.exception_handler(StarletteHTTPException)
    async def http_error(request: Request, exc: StarletteHTTPException):
        default = "not_found" if exc.status_code == 404 else "request_failed"
        code = getattr(exc, "code", default)
        body = _body(code, str(exc.detail))
        body["error"].update(getattr(exc, "extra", {}))
        return JSONResponse(body, exc.status_code, headers=exc.headers)

    @app.exception_handler(RequestValidationError)
    async def validation_error(request: Request, exc: RequestValidationError):
        errors = [{k: v for k, v in e.items() if k in ("loc", "msg", "type")} for e in exc.errors()]
        return JSONResponse(_body("invalid_request", "The request is not valid.", jsonable_encoder(errors)), 422)

    @app.exception_handler(Exception)
    async def unexpected_error(request: Request, exc: Exception):
        return JSONResponse(_body("internal", "Something went wrong."), 500)
