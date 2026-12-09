import asyncio
import getpass
from sqlalchemy import select
from app.core.database import AsyncSessionLocal
from app.core.security import hash_password
from app.models.identity import User


async def bootstrap_super_admin(email: str, full_name: str, password: str) -> None:
    """Create the initial Super Admin via CLI without hardcoding any password in source."""
    async with AsyncSessionLocal() as db:
        existing = (await db.execute(select(User).where(User.email == email))).scalar_one_or_none()
        if existing:
            print(f"User {email} already exists.")
            return
        admin = User(
            email=email,
            full_name=full_name,
            password_hash=hash_password(password),
            is_super_admin=True,
            is_active=True,
        )
        db.add(admin)
        await db.commit()
        print(f"Super Admin {email} created successfully.")


if __name__ == "__main__":
    email_in = input("Super Admin Email: ").strip()
    name_in = input("Full Name: ").strip()
    pw_in = getpass.getpass("Password: ")
    asyncio.run(bootstrap_super_admin(email_in, name_in, pw_in))
