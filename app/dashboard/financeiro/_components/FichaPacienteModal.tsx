'use client'

import { corAvatarD, iniciaisD, type PacienteFicha } from './shared'

export default function FichaPacienteModal({ carregando, paciente, onFechar }: {
  carregando: boolean
  paciente: PacienteFicha | null
  onFechar: () => void
}) {
  return (
    <div className="modal-overlay" onClick={onFechar}>
      <div className="modal max-w-lg" onClick={e => e.stopPropagation()}>
        <div className="modal-header">
          <h3 className="modal-title">Ficha do Paciente</h3>
          <button onClick={onFechar} className="nav-icon hover:text-red-400 transition-colors">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M18 6L6 18M6 6l12 12"/></svg>
          </button>
        </div>

        {carregando ? (
          <p className="page-subtitle">Carregando...</p>
        ) : !paciente ? (
          <p className="page-subtitle">Paciente não encontrado.</p>
        ) : (
          <div className="flex flex-col gap-4">
            <div className="flex items-center gap-3">
              <div className={`patient-avatar ${corAvatarD(paciente.nome)}`}>{iniciaisD(paciente.nome)}</div>
              <p className="text-base font-medium" style={{ color: 'var(--text-1)' }}>{paciente.nome}</p>
            </div>

            <div>
              <p className="text-xs font-semibold uppercase tracking-widest mb-1" style={{ color: 'var(--text-3)' }}>Dados pessoais</p>
              <div className="grid grid-cols-2 gap-x-6 gap-y-1 text-xs">
                <span style={{ color: 'var(--text-3)' }}>CPF</span>
                <span style={{ color: 'var(--text-1)' }}>{paciente.cpf || '—'}</span>
                <span style={{ color: 'var(--text-3)' }}>Nascimento</span>
                <span style={{ color: 'var(--text-1)' }}>{paciente.data_nascimento ? paciente.data_nascimento.split('-').reverse().join('/') : '—'}</span>
                <span style={{ color: 'var(--text-3)' }}>Telefone</span>
                <span style={{ color: 'var(--text-1)' }}>{paciente.telefone || '—'}</span>
                <span style={{ color: 'var(--text-3)' }}>E-mail</span>
                <span style={{ color: 'var(--text-1)' }}>{paciente.email || '—'}</span>
              </div>
            </div>

            <div>
              <p className="text-xs font-semibold uppercase tracking-widest mb-1" style={{ color: 'var(--text-3)' }}>Endereço</p>
              <p className="text-xs" style={{ color: 'var(--text-1)' }}>
                {paciente.endereco || paciente.numero || paciente.bairro || paciente.cidade || paciente.estado || paciente.cep ? (
                  <>
                    {[paciente.endereco, paciente.numero].filter(Boolean).join(', ')}
                    {paciente.complemento ? ` - ${paciente.complemento}` : ''}
                    {paciente.bairro ? ` · ${paciente.bairro}` : ''}
                    {(paciente.cidade || paciente.estado) ? ` · ${[paciente.cidade, paciente.estado].filter(Boolean).join('/')}` : ''}
                    {paciente.cep ? ` · CEP ${paciente.cep}` : ''}
                  </>
                ) : '—'}
              </p>
            </div>

            {paciente.observacoes && (
              <div>
                <p className="text-xs font-semibold uppercase tracking-widest mb-1" style={{ color: 'var(--text-3)' }}>Observações</p>
                <p className="text-xs" style={{ color: 'var(--text-1)' }}>{paciente.observacoes}</p>
              </div>
            )}
          </div>
        )}

        <div className="flex gap-2 mt-5">
          <button onClick={onFechar} className="btn-secondary flex-1 py-2">Fechar</button>
        </div>
      </div>
    </div>
  )
}
