import { generateJoinCode } from "./join-code";

describe("generateJoinCode", () => {
  it("returns six characters from the unambiguous alphabet", () => {
    for (let index = 0; index < 50; index++) {
      expect(generateJoinCode()).toMatch(/^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$/);
    }
  });

  it("does not use characters that are misread when spoken", () => {
    const codes = Array.from({ length: 100 }, () => generateJoinCode()).join("");
    expect(codes).not.toMatch(/[IO01]/);
  });
});
