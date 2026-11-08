async function test() {
  const expressMod = await import("express");
  console.log("expressMod.default:", typeof expressMod.default);
  console.log("expressMod.static:", typeof expressMod.static);
  const express = expressMod.default;
  console.log("express.static:", typeof express.static);

  const app = express();
  app.use(expressMod.static("data"));
  app.listen(3004, () => {
    import("node:http").then(({ default: http }) => {
      http.get("http://localhost:3004/models/atlas.json", (res) => {
        console.log("status:", res.statusCode);
        process.exit(0);
      });
    });
  });
}
test();
