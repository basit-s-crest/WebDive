import { useState } from "react";

const empty = { fullName: "", email: "", phone: "", age: "", start: "", country: "", plan: "", news: false, terms: false, homeCity: "", workCity: "", about: "", password: "", card: "", staff: "" };

export function Join() {
  const [form, setForm] = useState(empty);
  const [sent, setSent] = useState("");
  // Every field is controlled: if React does not notice a change, it puts the old value back.
  const field = (name) => ({ name, value: form[name], onChange: (e) => setForm((f) => ({ ...f, [name]: e.target.value })) });
  const box = (name) => ({ type: "checkbox", name, checked: form[name], onChange: (e) => setForm((f) => ({ ...f, [name]: e.target.checked })) });
  return (
    <>
      <h1>Join the library</h1>
      <form onSubmit={(e) => { e.preventDefault(); setSent(form.fullName); }}>
        <label>Full name * <input required {...field("fullName")} /></label>
        <label>Email address <input type="email" {...field("email")} /></label>
        <label>Mobile number <input type="tel" {...field("phone")} /></label>
        <label>Age <input type="number" min="5" max="120" {...field("age")} /></label>
        <label>Start date <input type="date" {...field("start")} /></label>
        <label>Country
          <select {...field("country")}><option value="">Select one</option><option value="in">India</option><option value="id">Indonesia</option><option value="us">United States</option></select>
        </label>
        <fieldset>
          <legend>Membership</legend>
          {["Basic", "Family"].map((plan) => <label key={plan} className="row"><input type="radio" name="plan" checked={form.plan === plan} onChange={() => setForm((f) => ({ ...f, plan }))} />{plan}</label>)}
        </fieldset>
        <fieldset><legend>Home</legend><label>City <input {...field("homeCity")} /></label></fieldset>
        <fieldset><legend>Work</legend><label>City <input {...field("workCity")} /></label></fieldset>
        <label>About you <textarea {...field("about")} /></label>
        <label>Password <input type="password" {...field("password")} /></label>
        <label>Card number <input {...field("card")} /></label>
        <div data-voice-off=""><label>Staff code <input {...field("staff")} /></label></div>
        <label className="row"><input {...box("news")} />Send me news</label>
        <label className="row"><input {...box("terms")} />I agree to the terms and conditions</label>
        <button>Join now</button>
        <button type="button" onClick={() => setForm(empty)}>Delete my answers</button>
      </form>
      <p>{sent && `Welcome, ${sent}!`}</p>
      <pre>{JSON.stringify(form)}</pre>
    </>
  );
}
