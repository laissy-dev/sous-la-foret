# Sous la forêt

« Qu'y a-t-il sous votre forêt ? » On tape une commune. L'app choisit une forêt voisine, la passe au laser, cherche dans
le sol nu ce qui n'a pas l'air naturel, et dit si c'est répertorié ou non. Puis la forêt s'arrache et la forme apparaît.

Données : LiDAR HD de l'IGN. Rendu : SDK [Douar](https://douar.parcelx.fr) (WebGPU). Aucun serveur : que des fichiers.

## Lancer

Double-cliquer sur `lancer.bat`, qui ouvre http://localhost:5173/. Rien à installer.

Pour la montrer à quelqu'un : double-cliquer sur `partager.bat` et lui envoyer l'adresse `https://…lhr.life` affichée. Elle
marche tant que la fenêtre reste ouverte et change de temps en temps. Le tunnel gratuit est lent (15 s au démarrage).

| adresse | effet |
|---|---|
| `?site=3` | un des neuf sites racontés (1 à 9) |
| `?foret=1.873,48.648` | sonde ce carré d'un kilomètre ; c'est le lien que copie « Copier le lien » |
| `?qualite=medium` | `low`, `medium`, `high` ou `ultra` |
| `outils/banc.html` | le banc d'essai du détecteur (`banc.sonder([[nom, lon, lat]])` dans la console) |

Touches : Espace (forêt), X (rayons X), L (lampe), R (rotation), S (son), ← → (sites).

## Le chemin d'une découverte

1. **Où chercher** (`enquete.js`) : les carrés d'un kilomètre à moins de 5 km, boisés à 62 % au moins, de préférence près
   d'un lieu-dit parlant (la Motte, le Châtelet, les Fossés…). Rien de net ? On passe au suivant, déjà en préparation.
2. **Lire le sol** (`sol.js`) : une altitude par mètre, sans les arbres.
3. **Chercher** (`detecteur.js`, dans un Worker, 2 à 4 s) : enceintes fermées, tertres, longues levées droites. Une forme
   compte si elle dépasse de ses deux côtés, si son tour est continu et si le sol est calme dedans et autour.
4. **Écarter le moderne** : routes, bâtiments, étangs, carrières de la BD TOPO ; parois trop raides pour de la terre.
5. **Comparer** aux vestiges de la BD TOPO et à Wikidata. Une forme coupée par le bord du carré est relue, recentrée.

## Ce que ça vaut

Mesuré le 22 décembre 2026, au seuil de l'app (0,7) :

- **13 ouvrages retrouvés sur 24 (54 %)**, tirés au hasard parmi les mottes, camps et enceintes de l'IGN et jamais regardés
  pendant le réglage. « Retrouvé » : une forme à moins de 45 m du point, ou d'un demi-diamètre pour les grandes.
- **6 formes sur 11 km²** de forêts prises au hasard, avant même d'écarter le moderne.

Donc : une forêt « sans rien de net » peut cacher quelque chose, et une forme signalée peut être récente. **« Non répertorié »
veut dire absent de la BD TOPO et de Wikidata**, pas inconnu : la carte archéologique nationale n'est pas publique.
La hauteur des murs redressés est imaginée ; seul leur tracé est mesuré.

L'app ne donne pas de coordonnées, et le lien partagé mène au carré, pas à la forme. C'est voulu : ne pas guider les pilleurs.

## Les shaders (`shaders.js`)

| effet | où |
|---|---|
| l'onde qui arrache la forêt, les lucioles, la forêt fantôme sous rayons X | points LiDAR |
| les murs qui poussent le long du tracé, l'anneau du temps, la traîne du laser, la lumière rasante | terrain |
| le rideau du laser, le relief en or et bleu, les ombres portées, le halo | image |

Le SDK n'ouvre pas le shader des points et ne prend pas d'uniform. `moteur.js` retouche donc son WGSL à la compilation et
passe ses valeurs par des emplacements libres. **La version 0.9.2 est figée dans `vendor/`** ; après un changement de version,
la console nomme toute retouche qui ne s'applique plus.

## Avant de mettre en ligne

- Limiter la clé de `js/config.js` à votre domaine ([console Douar](https://assistant.parcelx.fr/douar)) : elle est visible.
- Servir en HTTPS (WebGPU et la position l'exigent) et compresser le JavaScript.
- Surveiller le solde Douar. Sonder une zone lit 16 blocs de terrain, et autant pour la suivante, préparée d'avance.
- Garder la mention IGN en bas de page : elle est obligatoire.
- Essayer sur de vrais téléphones : seul le format d'écran a été vérifié.

## Sources

IGN : LiDAR HD, RGE ALTI, BD ORTHO (dont 1950-1965), BD TOPO, CoSIA, cartes de Cassini et d'état-major (Licence Ouverte
Etalab 2.0). Wikidata (CC0). Communes : geo.api.gouv.fr. Contour de la France :
[france-geojson](https://github.com/gregoiredavid/france-geojson). Les récits des neuf sites viennent des pages citées dans
chaque fiche, Wikipédia pour la plupart.
