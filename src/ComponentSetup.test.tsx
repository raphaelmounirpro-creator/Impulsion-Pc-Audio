import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { ComponentSetup } from "./ComponentSetup";
import { native } from "./services/native";

vi.mock("./services/native", () => ({
  native: {
    tools: vi.fn(),
    installTools: vi.fn(),
    subscribeTools: vi.fn(),
  },
  errorMessage: (e: Error) => e.message,
}));

const ready = { name: "ffmpeg", version: "9", detail: "", ready: true };

it("attend le consentement et permet de réessayer après une erreur", async () => {
  const unsubscribe = vi.fn();
  vi.mocked(native.tools).mockResolvedValue([{ ...ready, ready: false }]);
  vi.mocked(native.subscribeTools).mockResolvedValue(unsubscribe);
  vi.mocked(native.installTools)
    .mockRejectedValueOnce(new Error("Connexion interrompue"))
    .mockResolvedValueOnce([ready]);
  render(<ComponentSetup />);
  const install = await screen.findByRole("button", { name: /Télécharger/ });
  expect(native.installTools).not.toHaveBeenCalled();
  fireEvent.click(install);
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Connexion interrompue",
  );
  fireEvent.click(screen.getByRole("button", { name: /Télécharger/ }));
  await waitFor(() => expect(screen.queryByRole("region")).toBeNull());
  expect(unsubscribe).toHaveBeenCalledTimes(2);
});
