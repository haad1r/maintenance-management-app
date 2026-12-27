import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { useNavigate } from 'react-router';
import type { Template } from '@shared/contracts/template';
import type { Entity } from '@shared/permissions';
import { api, refresh, useMe } from '../../api';
import { useKeepList } from '../listpage/state';
import type { PickItem } from '../pickers/sources';
import { useToast } from '../toast';

/** What the detail, edit and delete code needs to know about a kind of record. */
export interface Kind {
  entity: Entity | 'membership' | 'role';
  /** As in "New Location". */
  name: string;
  /** The page's address, and the server's collection. */
  path: string;
  resource: string;
}

export const recordQuery = <T>({ resource }: Kind, id: string) => ({ queryKey: [resource, 'one', id], queryFn: () => api<T>(`/${resource}/${id}`) });
export const useRecord = <T>(kind: Kind, id: string) => useQuery(recordQuery<T>(kind, id));

/** "Any" covers every record; "own" only those this person created. */
export function useMay() {
  const { permissions, user } = useMe();
  return (entity: Entity, action: 'edit' | 'delete', record: { createdBy: { id: string } | null }) =>
    permissions.includes(`${entity}.${action}_any`) || (record.createdBy?.id === user.id && permissions.includes(`${entity}.${action}_own`));
}

/** What happens after a create or edit form saves. */
export function useSaved({ resource, path, name, entity }: Kind, isNew: boolean) {
  const client = useQueryClient();
  const navigate = useNavigate();
  const keep = useKeepList();
  const toast = useToast();
  const here = useRef(false);
  useEffect(() => {
    here.current = true;
    return () => void (here.current = false);
  }, []);
  return (record: { id: string }) => {
    client.setQueryData([resource, 'one', record.id], record);
    refresh(client, entity);
    // Someone who moved on while it was being saved stays where they went.
    if (here.current) void navigate(keep(`${path}/${record.id}`), { replace: !isNew });
    toast(isNew ? `${name} created` : `${name} updated`);
  };
}

/** Choices already made when a create form opens, handed over by the page that linked to it. */
export interface Prefill {
  parent?: PickItem;
  location?: PickItem;
  asset?: PickItem;
  categories?: PickItem[];
  vendors?: PickItem[];
  customer?: PickItem;
  procedure?: PickItem;
  parts?: PickItem[];
  template?: Template;
}
