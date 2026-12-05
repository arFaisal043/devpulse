import { beforeEach, describe, expect, it, vi } from "vitest";
import type { NextFunction, Request, Response } from "express";
import jwt from "jsonwebtoken";
import { authMiddleware } from "../../src/middleware/auth.middleware";
import { CustomError } from "../../src/utils/customError";
import { pool } from "../../src/config";

vi.mock("../../src/config", () => ({
  pool: {
    query: vi.fn(),
  },
  default: {
    secret: "test-access-secret",
  },
}));

vi.mock("jsonwebtoken", () => ({
  default: {
    verify: vi.fn(),
  },
}));

const mockQuery = vi.mocked(pool.query);
const mockVerify = vi.mocked(jwt.verify);

describe("authMiddleware", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  const createRes = () => {
    const res = {
      status: vi.fn().mockReturnThis(),
      json: vi.fn().mockReturnThis(),
    };
    return res as unknown as Response;
  };

  it("verifies token, attaches decoded user to req.user, and calls next()", async () => {
    // Arrange
    const decoded = { id: 1, name: "Alice", email: "alice@devpulse.com", role: "contributor" };
    const req = { headers: { authorization: "valid-jwt-token" } } as unknown as Request;
    const res = createRes();
    const next = vi.fn() as unknown as NextFunction;
    mockVerify.mockReturnValueOnce(decoded as never);
    mockQuery.mockResolvedValueOnce({
      rows: [{ id: 1, email: "alice@devpulse.com", role: "contributor" }],
      rowCount: 1,
    } as never);

    // Act
    await authMiddleware(req, res, next);

    // Assert
    expect(mockVerify).toHaveBeenCalledWith("valid-jwt-token", "test-access-secret");
    expect(mockQuery).toHaveBeenCalledWith(
      expect.stringContaining("SELECT * FROM users WHERE email = $1"),
      ["alice@devpulse.com"],
    );
    expect(req.user).toEqual(decoded);
    expect(next).toHaveBeenCalledWith();
  });

  it("forwards 401 CustomError to next() when authorization header is missing", async () => {
    // Arrange
    const req = { headers: {} } as unknown as Request;
    const res = createRes();
    const next = vi.fn();

    // Act
    await authMiddleware(req, res, next as unknown as NextFunction);

    // Assert
    expect(mockVerify).not.toHaveBeenCalled();
    expect(next).toHaveBeenCalledTimes(1);
    const err = next.mock.calls[0]![0];
    expect(err).toBeInstanceOf(CustomError);
    expect(err).toMatchObject({
      statusCode: 401,
      message: "Unauthorized: Token missing or invalid",
    });
  });

  it("forwards JWT verification errors to next()", async () => {
    // Arrange
    const req = { headers: { authorization: "bad-token" } } as unknown as Request;
    const res = createRes();
    const next = vi.fn();
    const jwtError = new Error("invalid signature");
    mockVerify.mockImplementationOnce(() => {
      throw jwtError;
    });

    // Act
    await authMiddleware(req, res, next as unknown as NextFunction);

    // Assert
    expect(next).toHaveBeenCalledWith(jwtError);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("forwards 404 CustomError to next() when user does not exist in DB", async () => {
    // Arrange
    const req = { headers: { authorization: "valid-jwt" } } as unknown as Request;
    const res = createRes();
    const next = vi.fn();
    mockVerify.mockReturnValueOnce({ email: "ghost@devpulse.com" } as never);
    mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 } as never);

    // Act
    await authMiddleware(req, res, next as unknown as NextFunction);

    // Assert
    const err = next.mock.calls[0]![0];
    expect(err).toBeInstanceOf(CustomError);
    expect(err).toMatchObject({ statusCode: 404, message: "User not found!" });
  });

  it("responds with 403 when user role is outside allowed roles", async () => {
    // Arrange
    const req = { headers: { authorization: "valid-jwt" } } as unknown as Request;
    const res = {
      status: vi.fn().mockReturnThis(),
      json: vi.fn().mockReturnThis(),
    };
    const next = vi.fn();
    mockVerify.mockReturnValueOnce({ email: "x@devpulse.com", role: "guest" } as never);
    mockQuery.mockResolvedValueOnce({
      rows: [{ id: 9, email: "x@devpulse.com", role: "guest" }],
      rowCount: 1,
    } as never);

    // Act
    await authMiddleware(req, res as unknown as Response, next as unknown as NextFunction);

    // Assert
    expect(res.status).toHaveBeenCalledWith(403);
    expect(res.json).toHaveBeenCalledWith({
      success: false,
      message: "This profile is not allowed for access all users",
    });
  });
});
