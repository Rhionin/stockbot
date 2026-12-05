import { Navigate, useLocation, useParams } from 'react-router-dom';

export function ItemRedirect({ history = false }: { history?: boolean }) {
  const { itemId = '' } = useParams();
  const location = useLocation();
  const params = new URLSearchParams(location.search);
  params.set('item', itemId);
  return <Navigate replace to={{ pathname: '/inventory', search: params.toString(), hash: history ? '#history' : location.hash }} />;
}
