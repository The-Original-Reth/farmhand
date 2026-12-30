from __future__ import annotations

from fastapi import APIRouter, Depends, Request, Response
from pydantic import BaseModel
from sqlalchemy.orm import Session

from ..database import get_db
from ..errors import answer_errors
from ..services import access

# Farmhand's one password: signing a browser in and out, and setting it. What needs it is access_gate.py.
router = APIRouter(prefix="/access", tags=["access"])

CODES = {access.WrongPassword: 403, access.TooManyTries: 429}  # (not 401: that's "sign in first")


class SignIn(BaseModel):
    password: str


class PasswordChange(BaseModel):
    password: str | None  # the new one; null takes the password away
    current: str | None = None  # needed once there is one


def _address(request: Request) -> str:
    return request.client.host if request.client else ""


def _give_session(response: Response, request: Request, row: dict) -> None:
    # Only for Farmhand's own pages (strict), never readable by a script; it goes to every port of this host
    response.set_cookie(
        access.COOKIE, access.new_session(row), max_age=access.SIGNED_IN_FOR, httponly=True, samesite="strict",
        secure=request.url.scheme == "https",
    )


@router.get("")
def status(request: Request, response: Response, db: Session = Depends(get_db)):
    """Whether a password is set, and whether this browser is signed in (always, without a password)."""
    response.headers["Cache-Control"] = "no-store"
    row = access.saved(db)
    if row is None:
        return {"password_set": False, "signed_in": True}
    age = access.session_age(row, request.cookies.get(access.COOKIE))
    if age is not None and age > access.RENEW_AFTER:
        _give_session(response, request, row)
    return {"password_set": True, "signed_in": age is not None}


@router.get("/check", status_code=204)
def check():
    """204 for a browser that's signed in, 401 otherwise: the web server asks it before passing on a camera's video."""
    return Response(status_code=204)


@router.post("/sign-in")
def sign_in(body: SignIn, request: Request, response: Response, db: Session = Depends(get_db)):
    """403 for a wrong password, 429 after several of them."""
    row = access.saved(db)
    if row is not None:
        with answer_errors(codes=CODES):
            access.check(row, body.password, _address(request))
        _give_session(response, request, row)
    return {"password_set": row is not None, "signed_in": True}


@router.post("/sign-out")
def sign_out(response: Response, db: Session = Depends(get_db)):
    """This browser only. (A new password signs every browser out.)"""
    response.delete_cookie(access.COOKIE, httponly=True, samesite="strict")
    has_password = access.saved(db) is not None
    return {"password_set": has_password, "signed_in": not has_password}


@router.put("/password")
def set_password(body: PasswordChange, request: Request, response: Response, db: Session = Depends(get_db)):
    """Set, change or (null) take away the password. Every other browser has to sign in again; this one stays in."""
    with answer_errors(codes=CODES):
        row = access.set_password(db, body.password, body.current, _address(request))
    if row is None:
        response.delete_cookie(access.COOKIE, httponly=True, samesite="strict")
    else:
        _give_session(response, request, row)
    return {"password_set": row is not None, "signed_in": True}
