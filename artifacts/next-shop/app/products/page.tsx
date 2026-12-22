"use client";
import Link from "next/link";
import { useState } from "react";

const items = ["Tent", "Lantern", "Backpack"];

export default function Products() {
  const [filter, setFilter] = useState("");
  const [cart, setCart] = useState<string[]>([]);
  return (
    <>
      <h1>All gear</h1>
      <input type="search" aria-label="Search gear" value={filter} onChange={(e) => setFilter(e.target.value)} />
      <p id="cart">Cart: {cart.join(", ") || "empty"}</p>
      <ul>
        {items.filter((i) => i.toLowerCase().includes(filter.toLowerCase())).map((name) => (
          <li key={name}>
            <h2>{name}</h2>
            <Link href={`/products/${items.indexOf(name) + 1}`}>Details</Link>
            <button onClick={() => setCart([...cart, name])}>Add to cart</button>
          </li>
        ))}
      </ul>
    </>
  );
}
