const res = await fetch("http://localhost:8080/v1/chat/completions", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({
    model: "local",
    messages: [{ role: "user", content: "Hello, how are you?" }],
  }),
});
const data = await res.json();
console.log(data.choices[0].message.content);