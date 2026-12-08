const readline = require("node:readline");
readline.createInterface({ input: process.stdin }).on("line", (line) => {
  const req = JSON.parse(line);
  if (req.method === "crash") return process.exit(3);
  if (req.method === "hang") return;
  process.stderr.write("diagnostic only\n");
  process.stdout.write(
    JSON.stringify({ version: 1, requestId: "unrelated", result: "ignore" }) +
      "\n",
  );
  process.stdout.write(
    JSON.stringify({
      version: 1,
      requestId: req.requestId,
      result: req.params,
    }) + "\n",
  );
});
