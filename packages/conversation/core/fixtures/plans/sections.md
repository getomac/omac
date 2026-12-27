# Migration du formulaire de contact

## Contexte
Le formulaire envoie un e-mail directement depuis le thème.

## Étape 1 : Isoler l'envoi
Déplacer l'appel à `wp_mail` dans une classe `ContactMailer`.

## Étape 2 : Valider les champs
Refuser un e-mail invalide avant l'envoi.
Afficher l'erreur sous le champ.

## Étape 3 : Couvrir par un test
Un test PHPUnit sur `ContactMailer` avec `wp_mail` remplacé.

## Vérification
Envoyer un message depuis le front et le retrouver dans la boîte de test.
