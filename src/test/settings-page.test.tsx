import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor, cleanup, fireEvent } from "@testing-library/react";

const auth = vi.hoisted(() => ({ signOut: vi.fn() }));
vi.mock("next-auth/react", () => ({ signOut: auth.signOut }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast }));

import { SettingsContent } from "@/components/settings-content";

let aiSetting = { available: true, enabled: false };
let exportResponse: { ok: boolean; body?: unknown } = { ok: true };
let deleteResponse: { ok: boolean; body: unknown } = { ok: true, body: { success: true, bankConnectionsCancelled: 0, bankConnectionsNotCancelled: 0 } };
const allCalls = () => (fetch as unknown as ReturnType<typeof vi.fn>).mock.calls as [string, RequestInit | undefined][];
// The assistant setting is loaded on every render of the page; the other tests care about everything else.
const calls = () => allCalls().filter(([url]) => url !== "/api/user/ai");

beforeEach(() => {
  vi.clearAllMocks();
  deleteResponse = { ok: true, body: { success: true, bankConnectionsCancelled: 0, bankConnectionsNotCancelled: 0 } };
  exportResponse = { ok: true };
  aiSetting = { available: true, enabled: false };
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (url === "/api/user/ai" && init?.method === "PATCH") {
      aiSetting = { ...aiSetting, enabled: JSON.parse(String(init.body)).enabled };
      return { ok: true, json: async () => aiSetting };
    }
    if (url === "/api/user/ai") return { ok: true, json: async () => aiSetting };
    if (url === "/api/user/export")
      return {
        ok: exportResponse.ok,
        json: async () => exportResponse.body ?? {},
        blob: async () => new Blob(["{}"], { type: "application/json" }),
        headers: { get: (k: string) => (k === "Content-Disposition" ? 'attachment; filename="financetrack-data-2026-11-25.json"' : null) },
      };
    if (url === "/api/user" && init?.method === "DELETE") return { ok: deleteResponse.ok, json: async () => deleteResponse.body };
    throw new Error(`unexpected ${url}`);
  }));
});
afterEach(cleanup);

const openDialog = async () => {
  render(<SettingsContent />);
  fireEvent.click(screen.getByRole("button", { name: /Delete my account/ }));
  return screen.findByLabelText("Password");
};

describe("Settings: delete my account", () => {
  it("does not delete anything until the password is entered and confirmed", async () => {
    await openDialog();
    const confirm = screen.getByRole("button", { name: "Delete everything" }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    expect(calls()).toHaveLength(0);
  });

  it("sends the password, then says it is done and signs out when closed", async () => {
    const field = await openDialog();
    fireEvent.change(field, { target: { value: "my-password-1" } });
    fireEvent.click(screen.getByRole("button", { name: "Delete everything" }));
    expect(await screen.findByText("Your account has been deleted")).toBeTruthy();
    expect(calls()[0][0]).toBe("/api/user");
    expect(JSON.parse(String(calls()[0][1]!.body))).toEqual({ password: "my-password-1" });
    expect(screen.queryByTestId("bank-not-cancelled")).toBeNull();
    expect(auth.signOut).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(auth.signOut).toHaveBeenCalledWith({ callbackUrl: "/" });
  });

  it("keeps the dialog open and shows the reason when the password is wrong", async () => {
    deleteResponse = { ok: false, body: { error: "Incorrect password" } };
    const field = await openDialog();
    fireEvent.change(field, { target: { value: "wrong" } });
    fireEvent.click(screen.getByRole("button", { name: "Delete everything" }));
    expect((await screen.findByRole("alert")).textContent).toBe("Incorrect password");
    expect(screen.queryByText("Your account has been deleted")).toBeNull();
    expect(auth.signOut).not.toHaveBeenCalled();
  });

  it("tells the user when a bank connection could not be cancelled", async () => {
    deleteResponse = { ok: true, body: { success: true, bankConnectionsCancelled: 1, bankConnectionsNotCancelled: 2 } };
    const field = await openDialog();
    fireEvent.change(field, { target: { value: "pw" } });
    fireEvent.click(screen.getByRole("button", { name: "Delete everything" }));
    const note = await screen.findByTestId("bank-not-cancelled");
    expect(note.textContent).toContain("2 bank connections");
    expect(note.textContent).toContain("bank's app");
  });

  it("clears the password when cancelled", async () => {
    const field = await openDialog();
    fireEvent.change(field, { target: { value: "pw" } });
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByLabelText("Password")).toBeNull());
    fireEvent.click(screen.getByRole("button", { name: /Delete my account/ }));
    expect(((await screen.findByLabelText("Password")) as HTMLInputElement).value).toBe("");
    expect(calls()).toHaveLength(0);
  });
});

describe("Settings: download my data", () => {
  it("downloads the file under the name the server gives it", async () => {
    const created = vi.fn(() => "blob:fake");
    const revoked = vi.fn();
    Object.assign(URL, { createObjectURL: created, revokeObjectURL: revoked });
    const clicked: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      clicked.push(this.download);
    });
    render(<SettingsContent />);
    fireEvent.click(screen.getByRole("button", { name: /Download my data/ }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Your data was downloaded"));
    expect(calls().map((c) => c[0])).toEqual(["/api/user/export"]);
    expect(clicked).toEqual(["financetrack-data-2026-11-25.json"]);
    expect(revoked).toHaveBeenCalledWith("blob:fake");
  });

  it("shows the reason when the download fails, and downloads nothing", async () => {
    exportResponse = { ok: false, body: { error: "Too many requests. Please try again later." } };
    const clicked = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    render(<SettingsContent />);
    fireEvent.click(screen.getByRole("button", { name: /Download my data/ }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Too many requests. Please try again later."));
    expect(clicked).not.toHaveBeenCalled();
    expect(toast.success).not.toHaveBeenCalled();
  });
});

describe("Settings: AI assistant", () => {
  it("is hidden where the assistant is not set up", async () => {
    aiSetting = { available: false, enabled: false };
    render(<SettingsContent />);
    await waitFor(() => expect(allCalls().some(([u]) => u === "/api/user/ai")).toBe(true));
    expect(screen.queryByText("AI assistant")).toBeNull();
  });

  it("explains what is sent, starts off, and turns on and off", async () => {
    render(<SettingsContent />);
    expect(await screen.findByText("AI assistant")).toBeTruthy();
    expect(screen.getByText(/sent to Anthropic/)).toBeTruthy();
    expect(screen.getByTestId("ai-status").textContent).toBe("Off");

    fireEvent.click(screen.getByRole("button", { name: "Turn on" }));
    await waitFor(() => expect(screen.getByTestId("ai-status").textContent).toBe("On"));
    expect(toast.success).toHaveBeenCalledWith("The assistant is turned on");
    expect(JSON.parse(String(allCalls().find(([, i]) => i?.method === "PATCH")![1]!.body))).toEqual({ enabled: true });

    fireEvent.click(screen.getByRole("button", { name: "Turn off" }));
    await waitFor(() => expect(screen.getByTestId("ai-status").textContent).toBe("Off"));
    expect(toast.success).toHaveBeenCalledWith("The assistant is turned off");
  });
});
