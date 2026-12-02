import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import ChatbotAvatar from "./ChatbotAvatar";

describe("ChatbotAvatar", () => {
  it("expone los tres estados visuales y mantiene los fotogramas de boca", () => {
    const { container, rerender } = render(<ChatbotAvatar estado="idle" />);
    const avatar = container.querySelector("svg");

    expect(avatar).toHaveClass("sigd-chatbot-avatar--idle");
    expect(container.querySelectorAll(".sigd-chatbot-avatar__mouth-frame")).toHaveLength(3);

    rerender(<ChatbotAvatar estado="talking" />);
    expect(avatar).toHaveClass("sigd-chatbot-avatar--talking");

    rerender(<ChatbotAvatar estado="listening" />);
    expect(avatar).toHaveClass("sigd-chatbot-avatar--listening");
  });
});
