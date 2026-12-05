import { describe, expect, it, vi } from "vitest";
import type { NextFunction, Request, Response } from "express";
import { globalErrorHandler } from "../../src/middleware/globalErrorHandler";
import { CustomError } from "../../src/utils/customError";

describe("globalErrorHandler", () => {
  const createRes = () => {
    const res = {
      status: vi.fn().mockReturnThis(),
      json: vi.fn().mockReturnThis(),
    };
    return res;
  };

  it("returns CustomError statusCode and message", () => {
    // Arrange
    const err = new CustomError("Issue not found", 404);
    const req = {} as Request;
    const res = createRes();
    const next = vi.fn() as unknown as NextFunction;

    // Act
    globalErrorHandler(err, req, res as unknown as Response, next);

    // Assert
    expect(res.status).toHaveBeenCalledWith(404);
    expect(res.json).toHaveBeenCalledWith({
      success: false,
      message: "Issue not found",
    });
  });

  it("defaults to status 500 and 'Internal Server Error' for generic errors without message", () => {
    // Arrange
    const err = {};
    const req = {} as Request;
    const res = createRes();
    const next = vi.fn() as unknown as NextFunction;

    // Act
    globalErrorHandler(err, req, res as unknown as Response, next);

    // Assert
    expect(res.status).toHaveBeenCalledWith(500);
    expect(res.json).toHaveBeenCalledWith({
      success: false,
      message: "Internal Server Error",
    });
  });
});
