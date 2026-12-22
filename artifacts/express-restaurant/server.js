import express from "express";

const app = express();
app.use(express.static("public"));
app.use(express.urlencoded({ extended: false }));

const dishes = ["Mushroom soup", "Lemon rice", "Apple tart"];
const page = (title, body) => `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>${title} - Copper Pot</title>
  <script src="/webdive.js" data-manifest="/webdive.manifest.json" data-log="http://localhost:4199/express-restaurant" defer></script>
</head>
<body>
  <nav><a href="/">Home</a> <a href="/menu">Food menu</a> <a href="/book">Reserve a table</a> <a href="/logout">Sign out</a></nav>
  <main><h1>${title}</h1>${body}</main>
</body>
</html>`;

app.get("/", (req, res) => res.send(page("Copper Pot", "<p>Slow food, warm room.</p>")));
app.get("/menu", (req, res) => res.send(page("Menu", dishes.map((name, i) => `<p><a href="/dishes/${i + 1}">${name}</a></p>`).join(""))));
app.get("/dishes/:id", (req, res) => {
  const name = dishes[Number(req.params.id) - 1];
  return name ? res.send(page(name, "<button>Add to order</button>")) : res.status(404).send(page("Not found", ""));
});
app.get("/book", (req, res) => res.send(page("Book a table", '<form method="post"><input name="who" aria-label="Your name"><button>Book table</button></form>')));
app.post("/book", (req, res) => res.redirect("/"));
app.get("/logout", (req, res) => res.send(page("Signed out", "")));
app.get("/api/dishes", (req, res) => res.json(dishes));

app.listen(4104, () => console.log("http://localhost:4104"));
