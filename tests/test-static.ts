import express from "express";
import { join } from "node:path";
import { createReadStream, statSync } from "node:fs";

const app = express();
const PORT = 3002;

app.use("/data", express.static(join(process.cwd(), "data")));
app.use("/wiki", express.static(join(process.cwd(), "wiki")));

app.listen(PORT, () => {
  console.log(`Static test server on ${PORT}`);
  import("node:http").then(({ default: http }) => {
    http.get(`http://localhost:${PORT}/data/models/atlas.json`, (res) => {
      console.log("atlas.json status:", res.statusCode);
      http.get(`http://localhost:${PORT}/wiki/sources/zhenjiu_dajeng/vol6.md`, (res2) => {
        console.log("vol6.md status:", res2.statusCode);
        process.exit(0);
      });
    });
  });
});
