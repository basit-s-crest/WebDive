import { createRoot } from "react-dom/client";
import { createBrowserRouter, Link, Outlet, RouterProvider } from "react-router-dom";
import { Home } from "./Home.jsx";
import { Join } from "./Join.jsx";

function Layout() {
  return (
    <>
      <nav><Link to="/">Home</Link><Link to="/join">Become a member</Link></nav>
      <Outlet />
    </>
  );
}

const router = createBrowserRouter([
  { path: "/", element: <Layout />, children: [{ index: true, element: <Home /> }, { path: "join", element: <Join /> }] },
]);

createRoot(document.getElementById("root")).render(<RouterProvider router={router} />);
