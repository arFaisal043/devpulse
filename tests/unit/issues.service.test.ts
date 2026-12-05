import { beforeEach, describe, expect, it, vi } from "vitest";
import { CustomError } from "../../src/utils/customError";
import { issueService } from "../../src/modules/issues/issues.service";
import { pool } from "../../src/config";

vi.mock("../../src/config", () => ({
  pool: {
    query: vi.fn(),
  },
}));

const mockQuery = vi.mocked(pool.query);

describe("issueService", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("createIssue", () => {
    it("creates a bug issue with valid data and returns the inserted row", async () => {
      // Arrange
      const issueData = {
        title: "Database timeout under load",
        description: "Pool exhausts after 50+ concurrent queries causing 500 errors.",
        type: "bug",
      };
      const reporterId = 1;
      const inserted = { id: 45, ...issueData, status: "open", reporter_id: 1 };
      mockQuery.mockResolvedValueOnce({ rows: [inserted], rowCount: 1 } as never);

      // Act
      const result = await issueService.createIssue(issueData, reporterId);

      // Assert
      expect(mockQuery).toHaveBeenCalledWith(
        "INSERT INTO issues (title, description, type, reporter_id) VALUES ($1, $2, $3, $4) RETURNING *",
        [issueData.title, issueData.description, "bug", 1],
      );
      expect(result).toEqual(inserted);
    });

    it("accepts boundary lengths: title of 150 chars and description of 20 chars", async () => {
      // Arrange
      const issueData = {
        title: "a".repeat(150),
        description: "b".repeat(20),
        type: "feature_request",
      };
      const inserted = { id: 46, ...issueData, status: "open", reporter_id: 2 };
      mockQuery.mockResolvedValueOnce({ rows: [inserted], rowCount: 1 } as never);

      // Act
      const result = await issueService.createIssue(issueData, 2);

      // Assert
      expect(result).toEqual(inserted);
    });

    it("throws 400 CustomError when title is missing or exceeds 150 characters", async () => {
      // Arrange
      const missingTitle = {
        title: "",
        description: "Valid description with more than twenty characters.",
        type: "bug",
      };
      const longTitle = {
        title: "a".repeat(151),
        description: "Valid description with more than twenty characters.",
        type: "bug",
      };

      // Act
      const actMissing = issueService.createIssue(missingTitle, 1);
      const actLong = issueService.createIssue(longTitle, 1);

      // Assert
      await expect(actMissing).rejects.toBeInstanceOf(CustomError);
      await expect(actMissing).rejects.toMatchObject({
        statusCode: 400,
        message: "Title is required and must be max 150 characters",
      });
      await expect(actLong).rejects.toMatchObject({
        statusCode: 400,
        message: "Title is required and must be max 150 characters",
      });
      expect(mockQuery).not.toHaveBeenCalled();
    });

    it("throws 400 CustomError when description is missing or shorter than 20 characters", async () => {
      // Arrange
      const shortDesc = {
        title: "Valid title",
        description: "a".repeat(19),
        type: "bug",
      };

      // Act
      const act = issueService.createIssue(shortDesc, 1);

      // Assert
      await expect(act).rejects.toMatchObject({
        statusCode: 400,
        message: "Description is required and must be min 20 characters",
      });
      expect(mockQuery).not.toHaveBeenCalled();
    });

    it("throws 400 CustomError when type is neither 'bug' nor 'feature_request'", async () => {
      // Arrange
      const invalidType = {
        title: "Valid title",
        description: "Valid description with at least twenty characters.",
        type: "task",
      };

      // Act
      const act = issueService.createIssue(invalidType, 1);

      // Assert
      await expect(act).rejects.toMatchObject({
        statusCode: 400,
        message: "Type must be bug or feature_request",
      });
      expect(mockQuery).not.toHaveBeenCalled();
    });

    it("propagates database errors on insert", async () => {
      // Arrange
      const issueData = {
        title: "Valid title",
        description: "Valid description with at least twenty characters.",
        type: "bug",
      };
      mockQuery.mockRejectedValueOnce(new Error("Insert failed"));

      // Act
      const act = issueService.createIssue(issueData, 1);

      // Assert
      await expect(act).rejects.toThrow("Insert failed");
    });
  });

  describe("getAllIssues", () => {
    it("returns issues formatted with nested reporter and defaults to newest sort", async () => {
      // Arrange
      const rows = [
        {
          id: 10,
          title: "Bug 1",
          description: "Description longer than twenty chars",
          type: "bug",
          status: "open",
          reporter_id: 3,
          reporter_name: "Alice",
          reporter_role: "contributor",
          created_at: "2026-01-20T10:00:00Z",
          updated_at: "2026-01-20T10:00:00Z",
        },
        {
          id: 11,
          title: "Orphan issue",
          description: "Description longer than twenty chars",
          type: "feature_request",
          status: "resolved",
          reporter_id: null,
          reporter_name: null,
          reporter_role: null,
          created_at: "2026-01-19T10:00:00Z",
          updated_at: "2026-01-19T10:00:00Z",
        },
      ];
      mockQuery.mockResolvedValueOnce({ rows, rowCount: 2 } as never);

      // Act
      const result = await issueService.getAllIssues();

      // Assert
      const [sql, values] = mockQuery.mock.calls[0]!;
      expect(sql).toContain("ORDER BY i.created_at DESC");
      expect(sql).not.toContain("WHERE");
      expect(values).toEqual([]);
      expect(result).toEqual([
        {
          id: 10,
          title: "Bug 1",
          description: "Description longer than twenty chars",
          type: "bug",
          status: "open",
          reporter: { id: 3, name: "Alice", role: "contributor" },
          created_at: "2026-01-20T10:00:00Z",
          updated_at: "2026-01-20T10:00:00Z",
        },
        {
          id: 11,
          title: "Orphan issue",
          description: "Description longer than twenty chars",
          type: "feature_request",
          status: "resolved",
          reporter: null,
          created_at: "2026-01-19T10:00:00Z",
          updated_at: "2026-01-19T10:00:00Z",
        },
      ]);
    });

    it("applies type, status (single & array), and sort=oldest filters", async () => {
      // Arrange
      mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 } as never);
      const query = {
        sort: "oldest",
        type: "bug",
        status: ["open", "in_progress"],
      };

      // Act
      const result = await issueService.getAllIssues(query);

      // Assert
      const [sql, values] = mockQuery.mock.calls[0]!;
      expect(sql).toContain("WHERE i.type = ANY($1) AND i.status = ANY($2)");
      expect(sql).toContain("ORDER BY i.created_at ASC");
      expect(values).toEqual([["bug"], ["open", "in_progress"]]);
      expect(result).toEqual([]);
    });

    it("propagates database errors during retrieval", async () => {
      // Arrange
      mockQuery.mockRejectedValueOnce(new Error("Query failed"));

      // Act
      const act = issueService.getAllIssues();

      // Assert
      await expect(act).rejects.toThrow("Query failed");
    });
  });

  describe("getIssuesById", () => {
    it("returns the formatted issue with nested reporter when found", async () => {
      // Arrange
      const row = {
        id: 5,
        title: "Single issue",
        description: "Detailed issue description text here",
        type: "bug",
        status: "in_progress",
        reporter_id: 2,
        reporter_name: "Bob",
        reporter_role: "maintainer",
        created_at: "2026-01-20T10:00:00Z",
        updated_at: "2026-01-20T11:00:00Z",
      };
      mockQuery.mockResolvedValueOnce({ rows: [row], rowCount: 1 } as never);

      // Act
      const result = await issueService.getIssuesById("5");

      // Assert
      expect(mockQuery).toHaveBeenCalledWith(expect.stringContaining("WHERE i.id = $1"), ["5"]);
      expect(result).toEqual({
        id: 5,
        title: "Single issue",
        description: "Detailed issue description text here",
        type: "bug",
        status: "in_progress",
        reporter: { id: 2, name: "Bob", role: "maintainer" },
        created_at: "2026-01-20T10:00:00Z",
        updated_at: "2026-01-20T11:00:00Z",
      });
    });

    it("throws 404 CustomError when issue is not found", async () => {
      // Arrange
      mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 } as never);

      // Act
      const act = issueService.getIssuesById("999");

      // Assert
      await expect(act).rejects.toMatchObject({
        statusCode: 404,
        message: "Here is not any issue!",
      });
    });
  });

  describe("updateIssue", () => {
    it("allows a contributor to update their own open issue fields", async () => {
      // Arrange
      const existingIssue = {
        id: 7,
        title: "Old title",
        description: "Old description longer than 20 chars",
        type: "bug",
        status: "open",
        reporter_id: 1,
      };
      const updatedIssue = {
        ...existingIssue,
        title: "New title",
        type: "feature_request",
      };
      mockQuery
        .mockResolvedValueOnce({ rows: [existingIssue], rowCount: 1 } as never)
        .mockResolvedValueOnce({ rows: [updatedIssue], rowCount: 1 } as never);

      // Act
      const result = await issueService.updateIssue(
        7,
        { title: "New title", type: "feature_request" },
        1,
        "contributor",
      );

      // Assert
      const [sql, values] = mockQuery.mock.calls[1]!;
      expect(sql).toBe(
        "UPDATE issues SET title = $1, type = $2, updated_at = NOW() WHERE id = $3 RETURNING *",
      );
      expect(values).toEqual(["New title", "feature_request", 7]);
      expect(result).toEqual(updatedIssue);
    });

    it("allows a maintainer to update another user's issue and change status", async () => {
      // Arrange
      const existingIssue = {
        id: 7,
        title: "Old title",
        description: "Old description longer than 20 chars",
        type: "bug",
        status: "open",
        reporter_id: 1,
      };
      const updatedIssue = { ...existingIssue, status: "resolved" };
      mockQuery
        .mockResolvedValueOnce({ rows: [existingIssue], rowCount: 1 } as never)
        .mockResolvedValueOnce({ rows: [updatedIssue], rowCount: 1 } as never);

      // Act
      const result = await issueService.updateIssue(7, { status: "resolved" }, 99, "maintainer");

      // Assert
      const [sql, values] = mockQuery.mock.calls[1]!;
      expect(sql).toBe("UPDATE issues SET status = $1, updated_at = NOW() WHERE id = $2 RETURNING *");
      expect(values).toEqual(["resolved", 7]);
      expect(result).toEqual(updatedIssue);
    });

    it("returns the existing issue unchanged when no updatable fields are provided", async () => {
      // Arrange
      const existingIssue = { id: 7, title: "Title", status: "open", reporter_id: 1 };
      mockQuery.mockResolvedValueOnce({ rows: [existingIssue], rowCount: 1 } as never);

      // Act
      const result = await issueService.updateIssue(7, {}, 1, "contributor");

      // Assert
      expect(mockQuery).toHaveBeenCalledTimes(1);
      expect(result).toEqual(existingIssue);
    });

    it("throws 404 CustomError when target issue does not exist", async () => {
      // Arrange
      mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 } as never);

      // Act
      const act = issueService.updateIssue(999, { title: "New" }, 1, "maintainer");

      // Assert
      await expect(act).rejects.toMatchObject({
        statusCode: 404,
        message: "Issue not found",
      });
    });

    it("throws 403 CustomError when contributor tries to update another user's issue", async () => {
      // Arrange
      mockQuery.mockResolvedValueOnce({
        rows: [{ id: 7, status: "open", reporter_id: 2 }],
        rowCount: 1,
      } as never);

      // Act
      const act = issueService.updateIssue(7, { title: "Hijack" }, 1, "contributor");

      // Assert
      await expect(act).rejects.toMatchObject({
        statusCode: 403,
        message: "Forbidden: You can only update your own issues",
      });
      expect(mockQuery).toHaveBeenCalledTimes(1);
    });

    it("throws 409 CustomError when contributor tries to update own non-open issue", async () => {
      // Arrange
      mockQuery.mockResolvedValueOnce({
        rows: [{ id: 7, status: "in_progress", reporter_id: 1 }],
        rowCount: 1,
      } as never);

      // Act
      const act = issueService.updateIssue(7, { title: "Edit" }, 1, "contributor");

      // Assert
      await expect(act).rejects.toMatchObject({
        statusCode: 409,
        message: "Conflict: You can only update issues with open status",
      });
    });

    it("throws 403 CustomError when contributor tries to change status of own open issue", async () => {
      // Arrange
      mockQuery.mockResolvedValueOnce({
        rows: [{ id: 7, status: "open", reporter_id: 1 }],
        rowCount: 1,
      } as never);

      // Act
      const act = issueService.updateIssue(7, { status: "resolved" }, 1, "contributor");

      // Assert
      await expect(act).rejects.toMatchObject({
        statusCode: 403,
        message: "Forbidden: Only maintainers can change status",
      });
    });

    it("throws 400 CustomError for invalid title, description, type, or status values", async () => {
      // Arrange
      const existing = { id: 7, status: "open", reporter_id: 1 };
      mockQuery.mockResolvedValue({ rows: [existing], rowCount: 1 } as never);

      // Act & Assert
      await expect(
        issueService.updateIssue(7, { title: "a".repeat(151) }, 1, "maintainer"),
      ).rejects.toMatchObject({ statusCode: 400, message: "Title max 150 chars" });

      await expect(
        issueService.updateIssue(7, { description: "too short" }, 1, "maintainer"),
      ).rejects.toMatchObject({ statusCode: 400, message: "Description min 20 chars" });

      await expect(
        issueService.updateIssue(7, { type: "invalid" }, 1, "maintainer"),
      ).rejects.toMatchObject({ statusCode: 400, message: "Invalid type" });

      await expect(
        issueService.updateIssue(7, { status: "closed" }, 1, "maintainer"),
      ).rejects.toMatchObject({ statusCode: 400, message: "Invalid status" });
    });
  });

  describe("deleteIssue", () => {
    it("deletes an existing issue when rowCount is greater than 0", async () => {
      // Arrange
      mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 1 } as never);

      // Act
      const result = await issueService.deleteIssue("7");

      // Assert
      expect(mockQuery).toHaveBeenCalledWith(
        expect.stringContaining("DELETE FROM issues WHERE id=$1"),
        ["7"],
      );
      expect(result).toBeUndefined();
    });

    it("throws 404 CustomError when issue to delete is not found", async () => {
      // Arrange
      mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 } as never);

      // Act
      const act = issueService.deleteIssue("999");

      // Assert
      await expect(act).rejects.toMatchObject({
        statusCode: 404,
        message: "Issue not found",
      });
    });

    it("propagates database errors on delete", async () => {
      // Arrange
      mockQuery.mockRejectedValueOnce(new Error("invalid input syntax for type integer"));

      // Act
      const act = issueService.deleteIssue("abc");

      // Assert
      await expect(act).rejects.toThrow("invalid input syntax for type integer");
    });
  });
});
