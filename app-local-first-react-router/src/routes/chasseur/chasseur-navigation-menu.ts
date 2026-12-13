import { useLocation } from 'react-router';
import { type MainNavigationProps } from '@codegouvfr/react-dsfr/MainNavigation';
import useZustandStore from '@app/zustand/store';

export default function useChasseurNavigationMenu(): MainNavigationProps.Item[] {
  const location = useLocation();
  const apiKeyApprovals = useZustandStore((state) => state.apiKeyApprovals);
  const federation = useZustandStore((state) => state.federation);
  const ccgEntityIds = useZustandStore((state) => state.ccgEntityIds);

  const navigationBase: MainNavigationProps.Item[] = [
    {
      text: 'Tableau de bord',
      isActive: location.pathname === '/app/chasseur/tableau-de-bord',
      linkProps: { to: '/app/chasseur/tableau-de-bord', href: '#' },
    },
    ...(federation
      ? [
          {
            text: 'Tableau de bord Fédération',
            isActive: location.pathname.startsWith('/app/chasseur/tableau-de-bord-federation'),
            linkProps: { to: '/app/chasseur/tableau-de-bord-federation', href: '#' },
          },
        ]
      : []),
    {
      text: 'Fiches',
      isActive: location.pathname.startsWith('/app/chasseur/fei') || location.pathname === '/app/chasseur',
      linkProps: { to: '/app/chasseur', href: '#' },
    },
    // fiches déposées dans les CCG dont l'utilisateur est propriétaire
    ...(ccgEntityIds.length
      ? [
          {
            text: 'Chambres froides',
            isActive: location.pathname.startsWith('/app/chasseur/chambres-froides'),
            linkProps: { to: '/app/chasseur/chambres-froides', href: '#' },
          },
        ]
      : []),
    {
      text: 'Paramètres',
      isActive: location.pathname.startsWith('/app/chasseur/profil'),
      menuLinks: [
        {
          text: 'Informations de chasse',
          isActive:
            location.pathname === '/app/chasseur/profil/informations-de-chasse' ||
            location.pathname === '/app/chasseur/profil/associations-de-chasse' ||
            location.pathname === '/app/chasseur/profil/ccgs',
          linkProps: {
            href: '#',
            to: '/app/chasseur/profil/informations-de-chasse',
          },
        },
        {
          text: 'Fédération',
          isActive: location.pathname === '/app/chasseur/profil/ma-federation',
          linkProps: {
            href: '#',
            to: '/app/chasseur/profil/ma-federation',
          },
        },
        {
          text: 'Coordonnées',
          isActive: location.pathname === '/app/chasseur/profil/coordonnees',
          linkProps: {
            href: '#',
            to: '/app/chasseur/profil/coordonnees',
          },
        },
        {
          text: 'Changer de mot de passe',
          isActive: location.pathname === '/app/chasseur/profil/mot-de-passe',
          linkProps: {
            href: '#',
            to: '/app/chasseur/profil/mot-de-passe',
          },
        },
        {
          text: 'Notifications',
          isActive: location.pathname === '/app/chasseur/profil/notifications',
          linkProps: {
            href: '#',
            to: '/app/chasseur/profil/notifications',
          },
        },
        {
          text: 'Partage de données',
          isActive: location.pathname === '/app/chasseur/profil/partage-de-mes-donnees',
          linkProps: {
            href: '#',
            to: '/app/chasseur/profil/partage-de-mes-donnees',
          },
        },
      ].filter((link) => {
        if (link.text === 'Fédération') return !!federation;
        if (link.text !== 'Partage de données') return true;
        return !!apiKeyApprovals?.length;
      }),
    },
    {
      text: 'Contact',
      isActive: location.pathname === '/app/chasseur/contact',
      linkProps: {
        to: '/app/chasseur/contact',
        href: '#',
      },
    },
  ];

  return navigationBase;
}
