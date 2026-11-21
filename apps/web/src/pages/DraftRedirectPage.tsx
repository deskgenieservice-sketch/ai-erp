// /drafts/:id:消息里的暂存稿链接 → 取暂存稿的单据类型后跳到填报页;找不到则提示并回流程中心
import { App, Spin } from 'antd';
import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate, useParams } from 'react-router';
import { api } from '../api/client';

export default function DraftRedirectPage() {
  const { t } = useTranslation();
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const { message } = App.useApp();

  useEffect(() => {
    let alive = true;
    api<{ id: string; docType: string }>(`/drafts/${id}`)
      .then((d) => { if (alive) navigate(`/biz/${d.docType}/new?draft=${d.id}`, { replace: true }); })
      .catch(() => {
        if (!alive) return;
        message.warning(t('p2.draftNotFound'));
        navigate('/flow/drafts', { replace: true });
      });
    return () => { alive = false; };
  }, [id, navigate, message, t]);

  return <div className="p-10 text-center"><Spin /></div>;
}
