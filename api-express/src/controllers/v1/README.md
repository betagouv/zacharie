# Clé d'accès API pour Zacharie

Il y a deux types de clé

- la clée dédiée à une entité, réclamée par l'entité en question : le champ `dedicated_to_entity_id` a une valeur
- la clée pour les tierces parties qui peut faire des demandes d'accès aux données de divers utilisateurs : le champ `dedicated_to_entity_id` n'a pas de valeur

## Périmètre d'une approbation d'utilisateur (clé tierce partie)

- Avant l'approbation, la clé n'apprend rien sur l'utilisateur : `POST /approval-request/user` répond `PENDING` pour un email inconnu (sans créer de demande), `habilitePourExamenInitial` vaut `null` tant que la demande n'est pas `APPROVED`, et les routes `/user` renvoient la même erreur 403 pour un email inconnu et pour une demande absente, en attente ou rejetée.
- Une fois approuvée, la clé lit les carcasses du périmètre de l'utilisateur (`getCarcasseAccessWhereForApiUser`), avec une restriction : seules les entités dont il est **ADMIN** comptent. Un MEMBER ne partage que ses propres carcasses (colonnes `*_user_id`). Même règle que pour l'approbation au nom d'une entité, qui exige un ADMIN. Les webhooks (`sendWebhook`) suivent le même périmètre.
- Le périmètre de l'application (`GET /carcasse`, `/sync`) reste ADMIN + MEMBER (`getCarcasseAccessWhere`).

## Génération du swagger

Il n'y a rien d'automatique pour le moment : j'ai essaye tsoa mais il y a trop de pollution. J'ai regardé du swagger/typescript, mais souvent c'est dans l'autre sens : on écrit le swagger et ça génère l'API.

Donc la solution est assez 2025 : on demande à Claude de générer le swagger en lisant le code.

Pour s'assurer (au minimum) que la doc est conforme à l'API, on a un test `./swagger-validation.test.ts`, que Claude doit mettre à jour à chaque modification de l'API.

## Documentation

Pour éviter toute confusion, il y a donc deux documentations :

- https://api.zacharie.beta.gouv.fr/v1/docs/cle-dediee/
- https://api.zacharie.beta.gouv.fr/v1/docs/tierces-parties/
