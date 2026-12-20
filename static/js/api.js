/**
 * REST API client for the Student Task Manager Python backend.
 */

export class ApiError extends Error {
  constructor(message, status = 500, fieldErrors = {}) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.fieldErrors = fieldErrors;
  }
}

async function request(path, options = {}) {
  const headers = { ...(options.headers || {}) };
  let body = options.body;

  if (body !== undefined && typeof body !== "string") {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(body);
  }

  let response;
  try {
    response = await fetch(path, {
      ...options,
      headers,
      body,
    });
  } catch {
    throw new ApiError("Unable to reach the server. Please make sure server.py is running.", 0);
  }

  let data = null;
  try {
    data = await response.json();
  } catch {
    data = null;
  }

  if (!response.ok) {
    throw new ApiError(
      data?.error || `Request failed (${response.status}).`,
      response.status,
      data?.field_errors || {}
    );
  }

  return data;
}

export const api = {
  getDashboard: () => request("/api/dashboard"),
  getCourses: () => request("/api/courses"),
  getReminders: (windowHours = 48) =>
    request(`/api/reminders?window_hours=${encodeURIComponent(windowHours)}`),

  listTasks: (params = {}) => {
    const query = new URLSearchParams();
    Object.entries(params).forEach(([key, value]) => {
      if (value !== undefined && value !== null && String(value).trim() !== "") {
        query.set(key, String(value).trim());
      }
    });
    const suffix = query.toString() ? `?${query.toString()}` : "";
    return request(`/api/tasks${suffix}`);
  },

  createTask: (payload) =>
    request("/api/tasks", { method: "POST", body: payload }),

  updateTask: (id, payload, partial = false) =>
    request(`/api/tasks/${id}`, {
      method: partial ? "PATCH" : "PUT",
      body: payload,
    }),

  deleteTask: (id) =>
    request(`/api/tasks/${id}`, { method: "DELETE" }),
};
