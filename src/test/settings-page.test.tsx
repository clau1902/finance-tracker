import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor, cleanup, fireEvent } from "@testing-library/react";

const auth = vi.hoisted(() => ({ signOut: vi.fn() }));
vi.mock("next-auth/react", () => ({ signOut: auth.signOut }));

import { SettingsContent } from "@/components/settings-content";

let deleteResponse: { ok: boolean; body: unknown } = { ok: true, body: { success: true, bankConnectionsCancelled: 0, bankConnectionsNotCancelled: 0 } };
const calls = () => (fetch as unknown as ReturnType<typeof vi.fn>).mock.calls as [string, RequestInit | undefined][];

beforeEach(() => {
  vi.clearAllMocks();
  deleteResponse = { ok: true, body: { success: true, bankConnectionsCancelled: 0, bankConnectionsNotCancelled: 0 } };
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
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
