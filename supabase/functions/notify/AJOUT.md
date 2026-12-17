# Ajout à déployer dans la fonction `notify` (avec la discussion sous les capsules)

Dans `Deno.serve`, juste après le bloc `else if (b.type === "to") { ... }`, ajouter :

```ts
  } else if (b.type === "romane") {
    sent = await sendTo("romane", String(b.title || "Querida").slice(0, 80), String(b.body || "").slice(0, 140));
```

Sans cet ajout, tout marche, mais Romane n'est pas prévenue quand un ami lui répond sous une capsule.
