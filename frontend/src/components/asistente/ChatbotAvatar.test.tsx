import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import ChatbotAvatar, { CHATBOT_AVATAR_SRC } from "./ChatbotAvatar";

describe("ChatbotAvatar", () => {
  it("usa la imagen aprobada y conserva los tres estados visuales", () => {
    const { container, rerender } = render(<ChatbotAvatar estado="idle" />);
    const avatar = container.querySelector(".sigd-asistente-robot");
    const imagen = container.querySelector("img.sigd-chatbot-avatar__image");

    expect(imagen).toHaveAttribute("src", CHATBOT_AVATAR_SRC);
    expect(container.querySelector("svg")).not.toBeInTheDocument();
    expect(container.querySelectorAll(".sigd-chatbot-avatar__feature")).toHaveLength(3);
    expect(avatar).toHaveClass("sigd-chatbot-avatar--idle");

    rerender(<ChatbotAvatar estado="talking" />);
    expect(avatar).toHaveClass("sigd-chatbot-avatar--talking");
    expect(imagen).toHaveAttribute("src", CHATBOT_AVATAR_SRC);

    rerender(<ChatbotAvatar estado="listening" />);
    expect(avatar).toHaveClass("sigd-chatbot-avatar--listening");
  });
});
