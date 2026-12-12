from sqlalchemy import create_engine, inspect

from app.database import initialize_manager_database


def test_fresh_and_existing_run_indexes_preserve_data_and_cover_history(tmp_path):
    engine = create_engine(f"sqlite:///{tmp_path / 'manager.db'}")
    expected = {"ix_runs_status": ["status"], "ix_runs_backup": ["action", "job_id", "status"]}

    def indexes():
        return {row["name"]: row["column_names"] for row in inspect(engine).get_indexes("runs")}

    try:
        initialize_manager_database(engine)
        assert indexes().items() >= expected.items()
        with engine.begin() as connection:
            from app.models import Run
            connection.execute(Run.__table__.insert(), {"id": 18, "status": "success", "action": "backup"})
            for name in expected:
                connection.exec_driver_sql(f"DROP INDEX {name}")
            connection.exec_driver_sql("PRAGMA user_version=135")
        for _ in range(2):
            assert not initialize_manager_database(engine)["rebuilt"]
            assert indexes().items() >= expected.items()
        with engine.connect() as connection:
            assert connection.exec_driver_sql("SELECT id, status FROM runs").all() == [(18, "success")]
            for index, query in [
                ("ix_runs_status", "SELECT id FROM runs WHERE status='running' ORDER BY id DESC"),
                ("ix_runs_backup", "SELECT job_id, max(id) FROM runs WHERE action='backup' "
                 "AND status IN ('success','warning') GROUP BY job_id"),
            ]:
                plan = connection.exec_driver_sql("EXPLAIN QUERY PLAN " + query).all()
                assert any(index in row[-1] for row in plan)
    finally:
        engine.dispose()
