import request from "supertest";
import type { Application } from "express";
import type { Pool } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { closeTestDb, initTestEnv, resetTestDb } from "./testDb";

describe("Issues API Integration Tests", () => {
  let app: Application;
  let pool: Pool;

  let contributorToken: string;
  let contributorId: number;
  let otherContributorToken: string;
  let maintainerToken: string;

  const signupAndLogin = async (
    name: string,
    email: string,
    role: "contributor" | "maintainer",
  ) => {
    await request(app).post("/api/auth/signup").send({
      name,
      email,
      password: "securePassword123",
      role,
    });
    const loginRes = await request(app).post("/api/auth/login").send({
      email,
      password: "securePassword123",
    });
    return {
      token: loginRes.body.data.accessToken as string,
      userId: loginRes.body.data.user.id as number,
    };
  };

  beforeAll(async () => {
    const env = await initTestEnv();
    app = env.app;
    pool = env.pool;
  });

  beforeEach(async () => {
    await resetTestDb();
    const contributor = await signupAndLogin("Alice", "alice@devpulse.com", "contributor");
    const other = await signupAndLogin("Charlie", "charlie@devpulse.com", "contributor");
    const maintainer = await signupAndLogin("Bob", "bob@devpulse.com", "maintainer");

    contributorToken = contributor.token;
    contributorId = contributor.userId;
    otherContributorToken = other.token;
    maintainerToken = maintainer.token;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    await closeTestDb();
  });

  describe("POST /api/issues", () => {
    it("creates a new issue for an authenticated user and defaults status to 'open'", async () => {
      const res = await request(app)
        .post("/api/issues")
        .set("Authorization", contributorToken)
        .send({
          title: "Database connection timeout under load",
          description: "Pool exhausts after 50+ concurrent queries causing 500 errors.",
          type: "bug",
        });

      expect(res.status).toBe(201);
      expect(res.body.success).toBe(true);
      expect(res.body.message).toBe("Issue created successfully");
      expect(res.body.data).toMatchObject({
        id: expect.any(Number),
        title: "Database connection timeout under load",
        type: "bug",
        status: "open",
        reporter_id: contributorId,
      });
    });

    it("rejects unauthorized request without Authorization header with 401", async () => {
      const res = await request(app).post("/api/issues").send({
        title: "Unauthorized issue",
        description: "This request should fail because there is no auth token.",
        type: "bug",
      });

      expect(res.status).toBe(401);
      expect(res.body).toEqual({
        success: false,
        message: "Unauthorized: Token missing or invalid",
      });
    });

    it("returns 404 when authenticated user was deleted from database", async () => {
      await pool.query("DELETE FROM users WHERE id = $1", [contributorId]);

      const res = await request(app)
        .post("/api/issues")
        .set("Authorization", contributorToken)
        .send({
          title: "Deleted user issue",
          description: "Token signature is valid, but user row no longer exists.",
          type: "bug",
        });

      expect(res.status).toBe(404);
      expect(res.body).toEqual({
        success: false,
        message: "User not found!",
      });
    });

    it("returns 500 for malformed JWT in Authorization header", async () => {
      const res = await request(app)
        .post("/api/issues")
        .set("Authorization", "invalid.jwt.token")
        .send({
          title: "Malformed JWT",
          description: "Token cannot be verified by jsonwebtoken.",
          type: "bug",
        });

      expect(res.status).toBe(500);
      expect(res.body.success).toBe(false);
    });

    it("rejects missing required fields with 400", async () => {
      const res = await request(app)
        .post("/api/issues")
        .set("Authorization", contributorToken)
        .send({
          description: "Missing title and type fields in this request body.",
        });

      expect(res.status).toBe(400);
      expect(res.body).toEqual({
        success: false,
        message: "Title is required and must be max 150 characters",
      });
    });

    it("rejects invalid request body (short description, long title, invalid type) with 400", async () => {
      const shortDescRes = await request(app)
        .post("/api/issues")
        .set("Authorization", contributorToken)
        .send({
          title: "Valid title",
          description: "Too short",
          type: "bug",
        });
      expect(shortDescRes.status).toBe(400);
      expect(shortDescRes.body.message).toBe("Description is required and must be min 20 characters");

      const longTitleRes = await request(app)
        .post("/api/issues")
        .set("Authorization", contributorToken)
        .send({
          title: "x".repeat(151),
          description: "Valid description with more than twenty characters.",
          type: "bug",
        });
      expect(longTitleRes.status).toBe(400);
      expect(longTitleRes.body.message).toBe("Title is required and must be max 150 characters");

      const invalidTypeRes = await request(app)
        .post("/api/issues")
        .set("Authorization", contributorToken)
        .send({
          title: "Valid title",
          description: "Valid description with more than twenty characters.",
          type: "invalid_type",
        });
      expect(invalidTypeRes.status).toBe(400);
      expect(invalidTypeRes.body.message).toBe("Type must be bug or feature_request");
    });
  });

  describe("GET /api/issues & GET /api/issues/:id", () => {
    it("retrieves issues with filtering, sorting, and nested reporter details", async () => {
      const first = await request(app)
        .post("/api/issues")
        .set("Authorization", contributorToken)
        .send({
          title: "First bug report",
          description: "First bug description that is long enough to pass.",
          type: "bug",
        });
      const second = await request(app)
        .post("/api/issues")
        .set("Authorization", maintainerToken)
        .send({
          title: "Feature suggestion",
          description: "Second feature description that is long enough to pass.",
          type: "feature_request",
        });

      await request(app)
        .patch(`/api/issues/${second.body.data.id}`)
        .set("Authorization", maintainerToken)
        .send({ status: "in_progress" });

      const listRes = await request(app).get("/api/issues?sort=oldest");
      expect(listRes.status).toBe(200);
      expect(listRes.body.data).toHaveLength(2);
      expect(listRes.body.data[0]).toMatchObject({
        id: first.body.data.id,
        title: "First bug report",
        reporter: { id: contributorId, name: "Alice", role: "contributor" },
      });

      const filteredRes = await request(app).get("/api/issues?type=feature_request&status=in_progress");
      expect(filteredRes.status).toBe(200);
      expect(filteredRes.body.data).toHaveLength(1);
      expect(filteredRes.body.data[0].id).toBe(second.body.data.id);

      const singleRes = await request(app).get(`/api/issues/${first.body.data.id}`);
      expect(singleRes.status).toBe(200);
      expect(singleRes.body.data).toMatchObject({
        id: first.body.data.id,
        title: "First bug report",
        reporter: { id: contributorId, name: "Alice", role: "contributor" },
      });
    });

    it("returns 404 when requesting a non-existent issue ID", async () => {
      const res = await request(app).get("/api/issues/999999");

      expect(res.status).toBe(404);
      expect(res.body).toEqual({
        success: false,
        message: "Here is not any issue!",
      });
    });

    it("returns 500 on unexpected non-numeric issue ID (PostgreSQL cast error)", async () => {
      const res = await request(app).get("/api/issues/not-a-number");

      expect(res.status).toBe(500);
      expect(res.body.success).toBe(false);
    });
  });

  describe("PATCH /api/issues/:id", () => {
    let issueId: number;

    beforeEach(async () => {
      const createRes = await request(app)
        .post("/api/issues")
        .set("Authorization", contributorToken)
        .send({
          title: "Original title",
          description: "Original description with at least twenty characters.",
          type: "bug",
        });
      issueId = createRes.body.data.id;
    });

    it("allows contributor to update their own open issue", async () => {
      const res = await request(app)
        .patch(`/api/issues/${issueId}`)
        .set("Authorization", contributorToken)
        .send({
          title: "Updated title by owner",
          type: "feature_request",
        });

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data).toMatchObject({
        id: issueId,
        title: "Updated title by owner",
        type: "feature_request",
        status: "open",
      });
    });

    it("allows maintainer to update any issue and change workflow status", async () => {
      const res = await request(app)
        .patch(`/api/issues/${issueId}`)
        .set("Authorization", maintainerToken)
        .send({
          status: "resolved",
        });

      expect(res.status).toBe(200);
      expect(res.body.data.status).toBe("resolved");
    });

    it("forbids another contributor from updating someone else's issue (403)", async () => {
      const res = await request(app)
        .patch(`/api/issues/${issueId}`)
        .set("Authorization", otherContributorToken)
        .send({ title: "Unauthorized edit" });

      expect(res.status).toBe(403);
      expect(res.body).toEqual({
        success: false,
        message: "Forbidden: You can only update your own issues",
      });
    });

    it("forbids contributor from changing issue status (403)", async () => {
      const res = await request(app)
        .patch(`/api/issues/${issueId}`)
        .set("Authorization", contributorToken)
        .send({ status: "in_progress" });

      expect(res.status).toBe(403);
      expect(res.body).toEqual({
        success: false,
        message: "Forbidden: Only maintainers can change status",
      });
    });

    it("returns 409 conflict when contributor updates own issue after status leaves 'open'", async () => {
      await request(app)
        .patch(`/api/issues/${issueId}`)
        .set("Authorization", maintainerToken)
        .send({ status: "in_progress" });

      const res = await request(app)
        .patch(`/api/issues/${issueId}`)
        .set("Authorization", contributorToken)
        .send({ title: "Too late edit" });

      expect(res.status).toBe(409);
      expect(res.body).toEqual({
        success: false,
        message: "Conflict: You can only update issues with open status",
      });
    });

    it("returns 400 for invalid update fields", async () => {
      const res = await request(app)
        .patch(`/api/issues/${issueId}`)
        .set("Authorization", maintainerToken)
        .send({ status: "archived" });

      expect(res.status).toBe(400);
      expect(res.body).toEqual({
        success: false,
        message: "Invalid status",
      });
    });

    it("returns 404 when updating a non-existent issue", async () => {
      const res = await request(app)
        .patch("/api/issues/999999")
        .set("Authorization", maintainerToken)
        .send({ title: "Does not exist" });

      expect(res.status).toBe(404);
      expect(res.body).toEqual({
        success: false,
        message: "Issue not found",
      });
    });
  });

  describe("DELETE /api/issues/:id", () => {
    let issueId: number;

    beforeEach(async () => {
      const createRes = await request(app)
        .post("/api/issues")
        .set("Authorization", contributorToken)
        .send({
          title: "Issue to delete",
          description: "Detailed description of issue that will be deleted.",
          type: "bug",
        });
      issueId = createRes.body.data.id;
    });

    it("deletes an existing issue for an authenticated user", async () => {
      const delRes = await request(app)
        .delete(`/api/issues/${issueId}`)
        .set("Authorization", maintainerToken);

      expect(delRes.status).toBe(200);
      expect(delRes.body).toEqual({
        success: true,
        message: "Issue deleted successfully!",
      });

      const getRes = await request(app).get(`/api/issues/${issueId}`);
      expect(getRes.status).toBe(404);
    });

    it("rejects unauthenticated delete request with 401", async () => {
      const res = await request(app).delete(`/api/issues/${issueId}`);

      expect(res.status).toBe(401);
      expect(res.body).toEqual({
        success: false,
        message: "Unauthorized: Token missing or invalid",
      });
    });

    it("returns 404 when deleting a non-existent issue", async () => {
      const res = await request(app)
        .delete("/api/issues/999999")
        .set("Authorization", maintainerToken);

      expect(res.status).toBe(404);
      expect(res.body).toEqual({
        success: false,
        message: "Issue not found",
      });
    });

    it("returns 500 when database throws unexpectedly during delete", async () => {
      vi.spyOn(pool, "query")
        .mockResolvedValueOnce({
          rows: [{ id: 3, email: "bob@devpulse.com", role: "maintainer" }],
          rowCount: 1,
        } as never)
        .mockRejectedValueOnce(new Error("Unexpected delete failure"));

      const res = await request(app)
        .delete(`/api/issues/${issueId}`)
        .set("Authorization", maintainerToken);

      expect(res.status).toBe(500);
      expect(res.body).toEqual({
        success: false,
        message: "Unexpected delete failure",
      });
    });
  });
});
