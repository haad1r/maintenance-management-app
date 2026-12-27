import { ChartColumn } from 'lucide-react';
import { useNavigate } from 'react-router';
import { useCan } from '../../api';
import { Button } from '../../ui/controls';

/** Opens the page where a report is put together. */
export function BuildReport() {
  const navigate = useNavigate();
  return useCan('workorder.view') ? <Button icon={<ChartColumn size={17} aria-hidden />} onClick={() => void navigate('/reporting/build')}>Build Report</Button> : null;
}
