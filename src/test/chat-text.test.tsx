import { describe, it, expect, afterEach } from "vitest";
import { render, cleanup } from "@testing-library/react";
import { ChatText, parseBlocks } from "@/components/chat-text";

afterEach(cleanup);

describe("ChatText", () => {
  it("shows bold text, bullet lists and numbered lists as real elements", () => {
    const { container } = render(
      <ChatText text={"You spent **€220** on dining out.\n\n- Cook twice a week\n- Skip **one** takeaway\n\n1. First\n2. Second"} />
    );
    expect(container.querySelector("strong")?.textContent).toBe("€220");
    expect([...container.querySelectorAll("ul li")].map((li) => li.textContent)).toEqual(["Cook twice a week", "Skip one takeaway"]);
    expect([...container.querySelectorAll("ol li")].map((li) => li.textContent)).toEqual(["First", "Second"]);
    expect(container.textContent).not.toContain("**");
  });

  it("turns headings into bold lines and keeps single line breaks", () => {
    const { container } = render(<ChatText text={"## Where it goes\nLine one\nLine two"} />);
    expect(container.querySelector("strong")?.textContent).toBe("Where it goes");
    expect(container.querySelectorAll("br").length).toBe(2);
  });

  it("never turns text into markup", () => {
    const { container } = render(<ChatText text={'<img src=x onerror="alert(1)"> and <b>bold</b> **ok**'} />);
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector("b")).toBeNull();
    expect(container.textContent).toContain("<img src=x");
    expect(container.querySelector("strong")?.textContent).toBe("ok");
  });

  it("leaves an unfinished **bold while the answer is still arriving", () => {
    const { container } = render(<ChatText text={"Savings so far **12"} />);
    expect(container.querySelector("strong")).toBeNull();
    expect(container.textContent).toBe("Savings so far **12");
  });

  it("ignores empty blocks", () => {
    expect(parseBlocks("\n\n\n")).toEqual([]);
  });
});
