"use strict";

const form = document.querySelector("#presenter-form");
const message = document.querySelector("#message");

async function submit(path, body) {
  const response = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body)
  });
  if (!response.ok) throw new Error(await response.text());
}

form.addEventListener("submit", async event => {
  event.preventDefault();
  message.hidden = true;
  const button = form.querySelector("button");
  button.disabled = true;
  try {
    await submit("/presenter/login", {
      username: form.elements.username.value,
      password: form.elements.password.value
    });
    form.elements.password.value = "";
    window.location.assign("/");
  } catch (error) {
    message.textContent = `Sign-in failed: ${error.message}`;
    message.hidden = false;
    button.disabled = false;
  }
});

document.querySelector("#sign-out").addEventListener("click", async () => {
  try {
    await submit("/presenter/logout", {});
    form.reset();
    message.textContent = "Signed out of presenter access.";
    message.hidden = false;
  } catch (error) {
    message.textContent = `Sign-out failed: ${error.message}`;
    message.hidden = false;
  }
});
