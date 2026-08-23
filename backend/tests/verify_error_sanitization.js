import "dotenv/config";
import { errorHandler } from "../src/middleware/errorHandler.js";

async function verifyErrorSanitization() {
  console.log("===============================================================");
  console.log("   VITALIS HEALTH: ERROR SANITIZATION LIVE VERIFICATION");
  console.log("===============================================================\n");

  // 1. MALFORMED JSON
  const res1 = await fetch("http://localhost:5000/api/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{ bad-json",
  });
  const data1 = await res1.json();
  console.log("1. Malformed JSON Response:");
  console.log("HTTP Status:", res1.status);
  console.log(JSON.stringify(data1, null, 2));

  // 2. CORS REJECTION
  const res2 = await fetch("http://localhost:5000/api/health", {
    headers: { Origin: "http://untrusted-attacker.com", "x-test-cors": "true" },
  });
  const data2 = await res2.json();
  console.log("\n2. CORS Rejection Response:");
  console.log("HTTP Status:", res2.status);
  console.log(JSON.stringify(data2, null, 2));

  // 3. PAYLOAD TOO LARGE
  const res3 = await fetch("http://localhost:5000/api/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ data: "x".repeat(1.2 * 1024 * 1024) }),
  });
  const data3 = await res3.json();
  console.log("\n3. Payload Too Large Response:");
  console.log("HTTP Status:", res3.status);
  console.log(JSON.stringify(data3, null, 2));

  // 4. CONTROLLED 500 ERROR
  let status500 = null;
  let data500 = null;
  const mockReq = {
    id: "req-500-controlled-probe",
    url: "/api/test/error",
    method: "GET",
    originalUrl: "/api/test/error",
  };
  const mockRes = {
    status(code) {
      status500 = code;
      return this;
    },
    json(payload) {
      data500 = payload;
      return this;
    },
  };
  errorHandler(
    new Error("Simulated unhandled runtime failure in C:\\Users\\sward\\app\\server.js:42"),
    mockReq,
    mockRes,
    () => {}
  );
  console.log("\n4. Controlled 500 Error Response:");
  console.log("HTTP Status:", status500);
  console.log(JSON.stringify(data500, null, 2));

  // VALIDATION CHECKS
  const allResponses = [data1, data2, data3, data500];
  const stringified = JSON.stringify(allResponses);

  const hasDevStack = stringified.includes("_devStack");
  const hasPaths = /([a-zA-Z]:\\|node_modules|\.js:\d+)/i.test(stringified);
  const hasStack = /at\s+/.test(stringified);

  console.log("\n===============================================================");
  console.log("                     VERIFICATION SUMMARY");
  console.log("===============================================================");
  console.log(`1. Malformed JSON: HTTP ${res1.status} (${data1.code}) — ${res1.status === 400 && data1.code === "INVALID_JSON" ? "PASS" : "FAIL"}`);
  console.log(`2. CORS rejection: HTTP ${res2.status} (${data2.code}) — ${res2.status === 403 && data2.code === "CORS_ORIGIN_DENIED" ? "PASS" : "FAIL"}`);
  console.log(`3. Payload too large: HTTP ${res3.status} (${data3.code}) — ${res3.status === 413 && data3.code === "PAYLOAD_TOO_LARGE" ? "PASS" : "FAIL"}`);
  console.log(`4. Controlled 500: HTTP ${status500} (${data500.code}) — ${status500 === 500 && data500.code === "INTERNAL_SERVER_ERROR" ? "PASS" : "FAIL"}`);
  console.log(`5. No _devStack/path/stack leakage: ${!hasDevStack && !hasPaths && !hasStack ? "PASS" : "FAIL"}`);
  console.log("===============================================================\n");
}

verifyErrorSanitization().catch(console.error);
