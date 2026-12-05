import request from "supertest";
import type { Application } from "express";
import type { Pool } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { closeTestDb, initTestEnv, resetTestDb } from "./testDb";

describe("Auth API Integration Tests", () => {
  let app: Application;
  let pool: Pool;

  beforeAll(async () => {
    const env = await initTestEnv();
    app = env.app;
    pool = env.pool;
  });

  beforeEach(async () => {
    await resetTestDb();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    await closeTestDb();
  });

  describe("GET /", () => {
    it("returns welcome response on root endpoint", async () => {
      const res = await request(app).get("/");

      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        success: true,
        message: "Welcome to DevPulse",
      });
    });

    it("returns 404 for unknown endpoints", async () => {
      const res = await request(app).get("/api/non-existent-route");

      expect(res.status).toBe(404);
    });
  });

  describe("POST /api/auth/signup", () => {
    it("registers a new contributor and persists user without returning password", async () => {
      const payload = {
        name: "Alice Doe",
        email: "alice@devpulse.com",
        password: "securePassword123",
        role: "contributor",
      };

      const res = await request(app).post("/api/auth/signup").send(payload);

      expect(res.status).toBe(201);
      expect(res.body.success).toBe(true);
      expect(res.body.message).toBe("User registered successfully!");
      expect(res.body.data).toMatchObject({
        id: expect.any(Number),
        name: "Alice Doe",
        email: "alice@devpulse.com",
        role: "contributor",
      });
      expect(res.body.data.password).toBeUndefined();

      const dbRes = await pool.query("SELECT id, email, role FROM users WHERE email = $1", [
        "alice@devpulse.com",
      ]);
      expect(dbRes.rowCount).toBe(1);
      expect(dbRes.rows[0]).toMatchObject({ email: "alice@devpulse.com", role: "contributor" });
    });

    it("registers a maintainer when role is 'maintainer'", async () => {
      const res = await request(app).post("/api/auth/signup").send({
        name: "Bob Maintainer",
        email: "bob@devpulse.com",
        password: "securePassword123",
        role: "maintainer",
      });

      expect(res.status).toBe(201);
      expect(res.body.data.role).toBe("maintainer");
    });

    it("rejects missing required fields with 400", async () => {
      const res = await request(app).post("/api/auth/signup").send({
        name: "Alice Doe",
        email: "alice@devpulse.com",
      });

      expect(res.status).toBe(400);
      expect(res.body).toEqual({
        success: false,
        message: "Name, Email and Password are required",
      });
    });

    it("rejects invalid request body where password is not a string with 400", async () => {
      const res = await request(app).post("/api/auth/signup").send({
        name: "Alice Doe",
        email: "alice@devpulse.com",
        password: 12345678,
      });

      expect(res.status).toBe(400);
      expect(res.body).toEqual({
        success: false,
        message: "Password must be a string",
      });
    });

    it("rejects malformed JSON request body with 400", async () => {
      const res = await request(app)
        .post("/api/auth/signup")
        .set("Content-Type", "application/json")
        .send('{"name": "Alice"');

      expect(res.status).toBe(400);
      expect(res.body.success).toBe(false);
    });

    it("rejects duplicate email registration with 400", async () => {
      const user = {
        name: "Alice Doe",
        email: "duplicate@devpulse.com",
        password: "securePassword123",
        role: "contributor",
      };

      const firstRes = await request(app).post("/api/auth/signup").send(user);
      expect(firstRes.status).toBe(201);

      const secondRes = await request(app).post("/api/auth/signup").send(user);
      expect(secondRes.status).toBe(400);
      expect(secondRes.body).toEqual({
        success: false,
        message: "Email already exists",
      });

      const dbRes = await pool.query("SELECT COUNT(*)::int AS count FROM users WHERE email = $1", [
        "duplicate@devpulse.com",
      ]);
      expect(dbRes.rows[0]?.count).toBe(1);
    });

    it("returns 500 on unexpected database failure", async () => {
      vi.spyOn(pool, "query").mockRejectedValueOnce(new Error("Unexpected DB error"));

      const res = await request(app).post("/api/auth/signup").send({
        name: "Alice Doe",
        email: "alice@devpulse.com",
        password: "securePassword123",
      });

      expect(res.status).toBe(500);
      expect(res.body).toEqual({
        success: false,
        message: "Unexpected DB error",
      });
    });
  });

  describe("POST /api/auth/login", () => {
    beforeEach(async () => {
      await request(app).post("/api/auth/signup").send({
        name: "Alice Doe",
        email: "alice@devpulse.com",
        password: "securePassword123",
        role: "contributor",
      });
    });

    it("logs in valid user, returns tokens, and sets httpOnly refreshToken cookie", async () => {
      const res = await request(app).post("/api/auth/login").send({
        email: "alice@devpulse.com",
        password: "securePassword123",
      });

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.message).toBe("Login successful!");
      expect(res.body.data.accessToken).toEqual(expect.any(String));
      expect(res.body.data.refreshToken).toEqual(expect.any(String));
      expect(res.body.data.user).toMatchObject({
        email: "alice@devpulse.com",
        name: "Alice Doe",
        role: "contributor",
      });
      expect(res.body.data.user.password).toBeUndefined();

      const cookies = res.headers["set-cookie"];
      expect(cookies).toBeDefined();
      expect(Array.isArray(cookies) ? cookies.join(";") : cookies).toContain("refreshToken=");
    });

    it("rejects missing required fields with 400", async () => {
      const res = await request(app).post("/api/auth/login").send({
        email: "alice@devpulse.com",
      });

      expect(res.status).toBe(400);
      expect(res.body).toEqual({
        success: false,
        message: "Email and password are required",
      });
    });

    it("rejects wrong password with 401", async () => {
      const res = await request(app).post("/api/auth/login").send({
        email: "alice@devpulse.com",
        password: "wrongPassword",
      });

      expect(res.status).toBe(401);
      expect(res.body).toEqual({
        success: false,
        message: "Invalid credentials",
      });
    });

    it("rejects non-existent user email with 401", async () => {
      const res = await request(app).post("/api/auth/login").send({
        email: "nobody@devpulse.com",
        password: "securePassword123",
      });

      expect(res.status).toBe(401);
      expect(res.body).toEqual({
        success: false,
        message: "Invalid credentials",
      });
    });
  });

  describe("POST /api/auth/refresh-token", () => {
    it("issues a new accessToken when valid refreshToken cookie is sent", async () => {
      await request(app).post("/api/auth/signup").send({
        name: "Alice Doe",
        email: "alice@devpulse.com",
        password: "securePassword123",
      });
      const loginRes = await request(app).post("/api/auth/login").send({
        email: "alice@devpulse.com",
        password: "securePassword123",
      });
      const refreshCookie = loginRes.headers["set-cookie"]!;

      const res = await request(app)
        .post("/api/auth/refresh-token")
        .set("Cookie", refreshCookie);

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.message).toBe("Token refreshed successfully");
      expect(res.body.data.accessToken).toEqual(expect.any(String));
    });

    it("rejects missing refreshToken cookie with 400", async () => {
      const res = await request(app).post("/api/auth/refresh-token");

      expect(res.status).toBe(400);
      expect(res.body).toEqual({
        success: false,
        message: "Refresh token is required",
      });
    });

    it("returns 401 when user for refreshToken no longer exists in DB", async () => {
      await request(app).post("/api/auth/signup").send({
        name: "Temp User",
        email: "temp@devpulse.com",
        password: "securePassword123",
      });
      const loginRes = await request(app).post("/api/auth/login").send({
        email: "temp@devpulse.com",
        password: "securePassword123",
      });
      await pool.query("DELETE FROM users WHERE email = $1", ["temp@devpulse.com"]);

      const res = await request(app)
        .post("/api/auth/refresh-token")
        .set("Cookie", loginRes.headers["set-cookie"]!);

      expect(res.status).toBe(401);
      expect(res.body).toEqual({
        success: false,
        message: "User no longer exists",
      });
    });

    it("returns 500 for malformed refreshToken JWT via globalErrorHandler", async () => {
      const res = await request(app)
        .post("/api/auth/refresh-token")
        .set("Cookie", ["refreshToken=not.a.valid.jwt"]);

      expect(res.status).toBe(500);
      expect(res.body.success).toBe(false);
    });
  });
});
