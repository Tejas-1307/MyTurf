from fastapi import HTTPException, status


class TurfOSException(HTTPException):
    """Base HTTP exception for TurfOS."""
    def __init__(self, status_code: int, detail: str, code: str = "error"):
        super().__init__(status_code=status_code, detail={"message": detail, "code": code})


class UnauthorizedException(TurfOSException):
    def __init__(self, detail: str = "Authentication required"):
        super().__init__(status.HTTP_401_UNAUTHORIZED, detail, "unauthorized")


class ForbiddenException(TurfOSException):
    def __init__(self, detail: str = "Insufficient permissions"):
        super().__init__(status.HTTP_403_FORBIDDEN, detail, "forbidden")


class NotFoundException(TurfOSException):
    def __init__(self, detail: str = "Resource not found"):
        super().__init__(status.HTTP_404_NOT_FOUND, detail, "not_found")
