# Plan : ajouter un export CSV à la liste des commandes

## Contexte
La page des commandes n'a pas d'export. On ajoute un bouton qui télécharge un CSV.

## Étapes
1. **Écrire le formateur CSV** — une fonction pure `toCsv(rows)` dans `src/csv.ts`, avec échappement des guillemets.
2. Ajouter la route `GET /orders.csv` qui lit les commandes filtrées et renvoie le fichier avec le bon `Content-Type`.
   ```ts
   res.setHeader('Content-Type', 'text/csv');
   ```
3. Brancher le bouton « Exporter » sur la route, dans l'en-tête de la liste :
   - désactivé pendant le chargement
   - même filtre que la liste
4. Tester : `toCsv` sur des cas limites (virgule, guillemet, saut de ligne).

## Vérification
- Le fichier s'ouvre dans un tableur avec les bonnes colonnes.

Open points: none
