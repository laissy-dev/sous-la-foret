# @parcelx/douar 0.9.2

Le LiDAR HD de l'IGN dans un canvas de votre page, en WebGPU. Un module ES sans dépendance, types
TypeScript compris.

    import { DouarMap } from '@parcelx/douar';
    const map = await DouarMap.create({ container: 'carte', accessKey: 'dk_…', center: [-4.1027, 47.996] });

- Documentation : https://douar.parcelx.fr/documentation/
- Pour un assistant IA : https://douar.parcelx.fr/llms.txt
- Clé d'accès et conditions d'utilisation : contact@parcelx.fr. L'usage du SDK demande une clé Douar.
- Données IGN (LiDAR HD, RGE ALTI, BD ORTHO, BD TOPO), Licence Ouverte Etalab 2.0 : mention à afficher.
