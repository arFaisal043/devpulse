import { beforeEach, describe, expect, it, vi } from "vitest";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { CustomError } from "../../src/utils/customError";
import { authservice } from "../../src/modules/auth/auth.service";
import { pool } from "../../src/config";

vi.mock("../../src/config", () => ({
  pool: {
    query: vi.fn(),
  },
  default: {
    secret: "test-access-secret",
    expiresIn: "1h",
    refreshSecret: "test-refresh-secret",
    refreshExpiresIn: "7d",
  },
}));

vi.mock("bcryptjs", () => ({
  default: {
    hash: vi.fn(),
    compare: vi.fn(),
  },
}));

vi.mock("jsonwebtoken", () => ({
  default: {
    sign: vi.fn(),
    verify: vi.fn(),
  },
}));

const mockQuery = vi.mocked(pool.query);
const mockHash = vi.mocked(bcrypt.hash);
const mockCompare = vi.mocked(bcrypt.compare);
const mockSign = vi.mocked(jwt.sign);
const mockVerify = vi.mocked(jwt.verify);

describe("authservice", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("registerUserService", () => {
    it("registers a contributor by default, hashes password, and omits password from response", async () => {
      // Arrange
      const input = {
        name: "Alice Doe",
        email: "alice@devpulse.com",
        password: "securePassword123",
        role: "contributor" as const,
      };
      const createdUser = {
        id: 1,
        name: "Alice Doe",
        email: "alice@devpulse.com",
        password: "hashed-password",
        role: "contributor",
        created_at: "2026-01-20T09:00:00Z",
        updated_at: "2026-01-20T09:00:00Z",
      };
      mockQuery
        .mockResolvedValueOnce({ rows: [], rowCount: 0 } as never)
        .mockResolvedValueOnce({ rows: [createdUser], rowCount: 1 } as never);
      mockHash.mockResolvedValueOnce("hashed-password" as never);

      // Act
      const result = await authservice.registerUserService(input);

      // Assert
      expect(mockQuery).toHaveBeenNthCalledWith(
        1,
        expect.stringContaining("SELECT id FROM users WHERE email = $1"),
        ["alice@devpulse.com"],
      );
      expect(mockHash).toHaveBeenCalledWith("securePassword123", 10);
      expect(mockQuery).toHaveBeenNthCalledWith(
        2,
        expect.stringContaining("INSERT INTO users"),
        ["Alice Doe", "alice@devpulse.com", "hashed-password", "contributor"],
      );
      expect(result).not.toHaveProperty("password");
      expect(result).toEqual({
        id: 1,
        name: "Alice Doe",
        email: "alice@devpulse.com",
        role: "contributor",
        created_at: "2026-01-20T09:00:00Z",
        updated_at: "2026-01-20T09:00:00Z",
      });
    });

    it("registers a maintainer when role is explicitly 'maintainer'", async () => {
      // Arrange
      const input = {
        name: "Bob Maintainer",
        email: "bob@devpulse.com",
        password: "securePassword123",
        role: "maintainer" as const,
      };
      const createdUser = {
        id: 2,
        name: "Bob Maintainer",
        email: "bob@devpulse.com",
        password: "hashed-password",
        role: "maintainer",
      };
      mockQuery
        .mockResolvedValueOnce({ rows: [], rowCount: 0 } as never)
        .mockResolvedValueOnce({ rows: [createdUser], rowCount: 1 } as never);
      mockHash.mockResolvedValueOnce("hashed-password" as never);

      // Act
      const result = await authservice.registerUserService(input);

      // Assert
      expect(mockQuery).toHaveBeenNthCalledWith(
        2,
        expect.stringContaining("INSERT INTO users"),
        ["Bob Maintainer", "bob@devpulse.com", "hashed-password", "maintainer"],
      );
      expect(result.role).toBe("maintainer");
    });

    it("defaults unknown role values to 'contributor'", async () => {
      // Arrange
      const input = {
        name: "Eve",
        email: "eve@devpulse.com",
        password: "securePassword123",
        role: "admin" as unknown as "contributor",
      };
      mockQuery
        .mockResolvedValueOnce({ rows: [], rowCount: 0 } as never)
        .mockResolvedValueOnce({
          rows: [{ id: 3, name: "Eve", email: "eve@devpulse.com", password: "h", role: "contributor" }],
          rowCount: 1,
        } as never);
      mockHash.mockResolvedValueOnce("h" as never);

      // Act
      const result = await authservice.registerUserService(input);

      // Assert
      expect(mockQuery).toHaveBeenNthCalledWith(
        2,
        expect.stringContaining("INSERT INTO users"),
        ["Eve", "eve@devpulse.com", "h", "contributor"],
      );
      expect(result.role).toBe("contributor");
    });

    it("throws 400 CustomError when required fields are missing", async () => {
      // Arrange
      const input = {
        name: "",
        email: "alice@devpulse.com",
        password: "securePassword123",
        role: "contributor" as const,
      };

      // Act
      const act = authservice.registerUserService(input);

      // Assert
      await expect(act).rejects.toBeInstanceOf(CustomError);
      await expect(act).rejects.toMatchObject({
        statusCode: 400,
        message: "Name, Email and Password are required",
      });
      expect(mockQuery).not.toHaveBeenCalled();
    });

    it("throws 400 CustomError when email already exists", async () => {
      // Arrange
      const input = {
        name: "Alice Doe",
        email: "alice@devpulse.com",
        password: "securePassword123",
        role: "contributor" as const,
      };
      mockQuery.mockResolvedValueOnce({ rows: [{ id: 1 }], rowCount: 1 } as never);

      // Act
      const act = authservice.registerUserService(input);

      // Assert
      await expect(act).rejects.toMatchObject({
        statusCode: 400,
        message: "Email already exists",
      });
      expect(mockHash).not.toHaveBeenCalled();
    });

    it("throws 400 CustomError when password is not a string", async () => {
      // Arrange
      const input = {
        name: "Alice Doe",
        email: "alice@devpulse.com",
        password: 12345678 as unknown as string,
        role: "contributor" as const,
      };
      mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 } as never);

      // Act
      const act = authservice.registerUserService(input);

      // Assert
      await expect(act).rejects.toMatchObject({
        statusCode: 400,
        message: "Password must be a string",
      });
      expect(mockHash).not.toHaveBeenCalled();
    });

    it("propagates database errors during user insertion", async () => {
      // Arrange
      const input = {
        name: "Alice Doe",
        email: "alice@devpulse.com",
        password: "securePassword123",
        role: "contributor" as const,
      };
      mockQuery
        .mockResolvedValueOnce({ rows: [], rowCount: 0 } as never)
        .mockRejectedValueOnce(new Error("DB connection lost"));
      mockHash.mockResolvedValueOnce("hashed-password" as never);

      // Act
      const act = authservice.registerUserService(input);

      // Assert
      await expect(act).rejects.toThrow("DB connection lost");
    });
  });

  describe("loginUserService", () => {
    it("authenticates user and returns accessToken, refreshToken, and sanitized user", async () => {
      // Arrange
      const credentials = {
        email: "alice@devpulse.com",
        password: "securePassword123",
      };
      const dbUser = {
        id: 1,
        name: "Alice Doe",
        email: "alice@devpulse.com",
        password: "hashed-password",
        role: "contributor",
        created_at: "2026-01-20T09:00:00Z",
        updated_at: "2026-01-20T09:00:00Z",
      };
      mockQuery.mockResolvedValueOnce({ rows: [dbUser], rowCount: 1 } as never);
      mockCompare.mockResolvedValueOnce(true as never);
      mockSign
        .mockReturnValueOnce("mock-access-token" as never)
        .mockReturnValueOnce("mock-refresh-token" as never);

      // Act
      const result = await authservice.loginUserService(credentials);

      // Assert
      expect(mockQuery).toHaveBeenCalledWith(
        expect.stringContaining("SELECT * FROM users WHERE email=$1"),
        ["alice@devpulse.com"],
      );
      expect(mockCompare).toHaveBeenCalledWith("securePassword123", "hashed-password");
      expect(mockSign).toHaveBeenNthCalledWith(
        1,
        { id: 1, name: "Alice Doe", email: "alice@devpulse.com", role: "contributor" },
        "test-access-secret",
        { expiresIn: "1h" },
      );
      expect(mockSign).toHaveBeenNthCalledWith(
        2,
        { id: 1, name: "Alice Doe", email: "alice@devpulse.com", role: "contributor" },
        "test-refresh-secret",
        { expiresIn: "7d" },
      );
      expect(result).toEqual({
        accessToken: "mock-access-token",
        refreshToken: "mock-refresh-token",
        user: {
          id: 1,
          name: "Alice Doe",
          email: "alice@devpulse.com",
          role: "contributor",
          created_at: "2026-01-20T09:00:00Z",
          updated_at: "2026-01-20T09:00:00Z",
        },
      });
    });

    it("throws 400 CustomError when email or password is missing", async () => {
      // Arrange
      const credentials = { email: "alice@devpulse.com", password: "" };

      // Act
      const act = authservice.loginUserService(credentials);

      // Assert
      await expect(act).rejects.toMatchObject({
        statusCode: 400,
        message: "Email and password are required",
      });
      expect(mockQuery).not.toHaveBeenCalled();
    });

    it("throws 401 CustomError when user is not found", async () => {
      // Arrange
      const credentials = { email: "missing@devpulse.com", password: "pass" };
      mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 } as never);

      // Act
      const act = authservice.loginUserService(credentials);

      // Assert
      await expect(act).rejects.toMatchObject({
        statusCode: 401,
        message: "Invalid credentials",
      });
      expect(mockCompare).not.toHaveBeenCalled();
    });

    it("throws 401 CustomError when password does not match", async () => {
      // Arrange
      const credentials = { email: "alice@devpulse.com", password: "wrongPassword" };
      mockQuery.mockResolvedValueOnce({
        rows: [{ id: 1, email: "alice@devpulse.com", password: "hashed-password" }],
        rowCount: 1,
      } as never);
      mockCompare.mockResolvedValueOnce(false as never);

      // Act
      const act = authservice.loginUserService(credentials);

      // Assert
      await expect(act).rejects.toMatchObject({
        statusCode: 401,
        message: "Invalid credentials",
      });
      expect(mockSign).not.toHaveBeenCalled();
    });
  });

  describe("refreshAccessToken", () => {
    it("verifies refresh token, loads user, and returns a new accessToken", async () => {
      // Arrange
      const refreshToken = "valid-refresh-token";
      const decoded = { id: 1, email: "alice@devpulse.com", role: "contributor" };
      const dbUser = {
        id: 1,
        name: "Alice Doe",
        email: "alice@devpulse.com",
        role: "contributor",
      };
      mockVerify.mockReturnValueOnce(decoded as never);
      mockQuery.mockResolvedValueOnce({ rows: [dbUser], rowCount: 1 } as never);
      mockSign.mockReturnValueOnce("new-access-token" as never);

      // Act
      const result = await authservice.refreshAccessToken(refreshToken);

      // Assert
      expect(mockVerify).toHaveBeenCalledWith("valid-refresh-token", "test-refresh-secret");
      expect(mockQuery).toHaveBeenCalledWith(
        expect.stringContaining("SELECT * FROM users WHERE email=$1"),
        ["alice@devpulse.com"],
      );
      expect(mockSign).toHaveBeenCalledWith(
        { id: 1, name: "Alice Doe", email: "alice@devpulse.com", role: "contributor" },
        "test-access-secret",
        { expiresIn: "1h" },
      );
      expect(result).toEqual({ accessToken: "new-access-token" });
    });

    it("throws 400 CustomError when refresh token is missing", async () => {
      // Arrange
      const refreshToken = "";

      // Act
      const act = authservice.refreshAccessToken(refreshToken);

      // Assert
      await expect(act).rejects.toMatchObject({
        statusCode: 400,
        message: "Refresh token is required",
      });
      expect(mockVerify).not.toHaveBeenCalled();
    });

    it("throws 401 CustomError when user no longer exists in database", async () => {
      // Arrange
      mockVerify.mockReturnValueOnce({ email: "deleted@devpulse.com" } as never);
      mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 } as never);

      // Act
      const act = authservice.refreshAccessToken("valid-refresh-token");

      // Assert
      await expect(act).rejects.toMatchObject({
        statusCode: 401,
        message: "User no longer exists",
      });
      expect(mockSign).not.toHaveBeenCalled();
    });

    it("propagates JWT verification errors for invalid or expired refresh tokens", async () => {
      // Arrange
      mockVerify.mockImplementationOnce(() => {
        throw new Error("jwt expired");
      });

      // Act
      const act = authservice.refreshAccessToken("expired-refresh-token");

      // Assert
      await expect(act).rejects.toThrow("jwt expired");
      expect(mockQuery).not.toHaveBeenCalled();
    });
  });
});
